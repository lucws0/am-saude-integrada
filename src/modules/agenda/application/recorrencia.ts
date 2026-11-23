import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import type { Prisma, PrismaClient } from "../../../shared/database/generated/prisma/client";
import { autorizar, type Solicitante } from "../../../shared/auth/policies/servidor";
import { AcessoNegado } from "../../../shared/auth/policies/erros";
import { filtroLeituraPrisma } from "../../../shared/auth/policies/filtros";
import { carregarChaveiro, type ChaveiroClinico } from "../../../shared/crypto/campos";
import { agendamentoSchema } from "../domain/sessoes";
import { ErroAgenda } from "../domain/configuracao";
import { expandirSemanal, regraSemanalSchema } from "../domain/recorrencia/semanal";
import { prepararDadosSessao } from "./preparar-sessao";
import { agendarNaTransacao } from "./sessoes";
import { traduzirErroReserva } from "../infrastructure/reservas-postgres";
const campos = agendamentoSchema.shape;
export const pedidoSerieSchema = z.strictObject({
  chavePedido: campos.chavePedido,
  pacienteId: campos.pacienteId,
  profissionalId: campos.profissionalId,
  servicoId: campos.servicoId,
  salaId: campos.salaId,
  modalidade: campos.modalidade,
  duracaoMin: campos.duracaoMin,
  motivoExcecao: campos.motivoExcecao,
  linkTeleatendimento: campos.linkTeleatendimento,
  regra: regraSemanalSchema,
});
type Pedido = z.infer<typeof pedidoSerieSchema>;
const hash = (d: unknown) => createHash("sha256").update(JSON.stringify(d)).digest("hex");
function sessao(d: Pedido, inicio: string) {
  const { regra: _regra, ...dados } = d;
  void _regra;
  return agendamentoSchema.parse({ ...dados, inicio });
}
async function autorizarPedido(tx: Prisma.TransactionClient, ator: Solicitante, d: Pedido) {
  const escopo = await autorizar(tx, ator, "agenda", "criar");
  if (escopo.proprioProfissional && escopo.profissionalId !== d.profissionalId)
    throw new AcessoNegado();
  const leitura = await autorizar(tx, ator, "pacienteAdministrativo", "ler");
  if (
    !(await tx.paciente.findFirst({
      where: filtroLeituraPrisma(leitura, "pacienteAdministrativo", {
        id: d.pacienteId,
        situacao: "ativo",
      }) as Prisma.PacienteWhereInput,
      select: { id: true },
    }))
  )
    throw new ErroAgenda(404, "PACIENTE_INDISPONIVEL", "Paciente indisponível para este acesso.");
  await tx.$queryRaw`SELECT id FROM "Clinica" WHERE id=${ator.clinicaId}::uuid FOR SHARE`;
  return tx.clinica.findUniqueOrThrow({
    where: { id: ator.clinicaId },
    select: { fusoHorario: true },
  });
}
async function previaNaTransacao(tx: Prisma.TransactionClient, ator: Solicitante, d: Pedido) {
  const clinica = await autorizarPedido(tx, ator, d);
  const expansao = expandirSemanal(d.regra, clinica.fusoHorario);
  const itens = [];
  const configuracoes = [];
  for (const o of expansao.ocorrencias) {
    const dados = sessao(d, o.inicio);
    let impedimento: { codigo: string; mensagem: string } | null = null;
    let fim: string | null = null;
    try {
      const {
        inicio: _inicio,
        chavePedido: _chave,
        pacienteId: _paciente,
        linkTeleatendimento: _link,
        ...preparacao
      } = dados;
      void _inicio;
      void _chave;
      void _paciente;
      void _link;
      const snapshot = await prepararDadosSessao(tx, ator, { ...preparacao, inicio: o.inicio });
      configuracoes.push(snapshot);
      fim = snapshot.fim;
      if (new Date(o.inicio) <= new Date())
        throw new ErroAgenda(400, "HORARIO_PASSADO", "Selecione apenas horários futuros.");
      if (
        !(await tx.vinculoAssistencial.findFirst({
          where: {
            clinicaId: ator.clinicaId,
            pacienteId: d.pacienteId,
            profissionalId: d.profissionalId,
            ativo: true,
            finalidade: "assistencia",
            iniciaEm: { lte: new Date(o.inicio) },
            OR: [{ encerraEm: null }, { encerraEm: { gte: new Date(fim) } }],
          },
          select: { id: true },
        }))
      )
        throw new ErroAgenda(
          400,
          "VINCULO_INELEGIVEL",
          "O vínculo assistencial não cobre todo o horário.",
        );
      const conflito = await tx.reservaAgenda.findFirst({
        where: {
          clinicaId: ator.clinicaId,
          ativa: true,
          inicio: { lt: new Date(fim) },
          fim: { gt: new Date(o.inicio) },
          OR: [
            { recursoTipo: "profissional", recursoId: d.profissionalId },
            { recursoTipo: "paciente", recursoId: d.pacienteId },
            ...(d.salaId ? [{ recursoTipo: "sala", recursoId: d.salaId }] : []),
          ],
        },
        select: { id: true },
      });
      if (conflito)
        throw new ErroAgenda(
          409,
          "CONFLITO_HORARIO",
          "Horário ocupado por profissional, paciente ou sala.",
        );
    } catch (e) {
      if (!(e instanceof ErroAgenda)) throw e;
      impedimento = { codigo: e.codigo, mensagem: e.message };
    }
    itens.push({ ...o, fim, impedimento });
  }
  return {
    fusoHorario: clinica.fusoHorario,
    itens,
    assinaturaPrevia: hash({ d, clinica, itens, configuracoes }),
    podeCriar: itens.length > 0 && itens.every((i) => !i.impedimento),
  };
}
export type PreviaSerie = Awaited<ReturnType<typeof previaNaTransacao>>;
export function criarGestaoRecorrencia(
  banco: PrismaClient,
  obterChaves: () => ChaveiroClinico = carregarChaveiro,
) {
  return {
    async previa(ator: Solicitante, entrada: unknown) {
      const d = pedidoSerieSchema.parse(entrada);
      return banco.$transaction((tx) => previaNaTransacao(tx, ator, d), { timeout: 30000 });
    },
    async criar(ator: Solicitante, entrada: unknown, assinaturaPrevia: string) {
      const d = pedidoSerieSchema.parse(entrada);
      z.string()
        .regex(/^[a-f0-9]{64}$/)
        .parse(assinaturaPrevia);
      try {
        return await banco.$transaction(
          async (tx) => {
            await autorizarPedido(tx, ator, d);
            await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(hashtextextended(${`serie:${ator.clinicaId}:${ator.id}:${d.chavePedido}`},0))`;
            const anterior = await tx.serieRecorrente.findUnique({
              where: {
                clinicaId_registradoPorId_chavePedido: {
                  clinicaId: ator.clinicaId,
                  registradoPorId: ator.id,
                  chavePedido: d.chavePedido,
                },
              },
              select: { id: true, pedidoHash: true },
            });
            if (anterior) {
              if (anterior.pedidoHash !== hash(d))
                throw new ErroAgenda(
                  409,
                  "PEDIDO_DIVERGENTE",
                  "Este envio já foi usado com outra série.",
                );
              // Revalida também habilitação e escopo do profissional antes de responder à repetição.
              const clinica = await tx.clinica.findUniqueOrThrow({
                where: { id: ator.clinicaId },
                select: { fusoHorario: true },
              });
              const o = expandirSemanal(d.regra, clinica.fusoHorario).ocorrencias[0];
              await prepararDadosSessao(tx, ator, {
                profissionalId: d.profissionalId,
                servicoId: d.servicoId,
                salaId: d.salaId,
                modalidade: d.modalidade,
                inicio: o.inicio,
                duracaoMin: d.duracaoMin,
                motivoExcecao: d.motivoExcecao,
              });
              return { id: anterior.id };
            }
            const previa = await previaNaTransacao(tx, ator, d);
            if (!previa.podeCriar)
              throw new ErroAgenda(
                409,
                "SERIE_IMPEDIDA",
                `Nenhuma sessão criada. Confira as datas: ${previa.itens
                  .filter((i) => i.impedimento)
                  .map((i) => i.data)
                  .join(", ")}. Gere uma nova prévia.`,
              );
            if (previa.assinaturaPrevia !== assinaturaPrevia)
              throw new ErroAgenda(
                409,
                "PREVIA_DESATUALIZADA",
                "A configuração mudou. Gere e revise uma nova prévia antes de confirmar.",
              );
            const serie = await tx.serieRecorrente.create({
              data: {
                clinicaId: ator.clinicaId,
                pacienteId: d.pacienteId,
                profissionalId: d.profissionalId,
                servicoId: d.servicoId,
                registradoPorId: ator.id,
                chavePedido: d.chavePedido,
                pedidoHash: hash(d),
                fusoHorario: previa.fusoHorario,
                regra: d.regra,
              },
            });
            for (const o of previa.itens) {
              try {
                const s = await agendarNaTransacao(
                  tx,
                  ator,
                  { ...sessao(d, o.inicio), chavePedido: randomUUID() },
                  obterChaves,
                );
                await tx.ocorrenciaSerie.create({
                  data: {
                    serieId: serie.id,
                    identidadeOriginal: o.identidadeOriginal,
                    sessaoId: s.id,
                  },
                });
              } catch (e) {
                if (e instanceof ErroAgenda && e.codigo === "CONFLITO_HORARIO")
                  throw new ErroAgenda(
                    409,
                    "SERIE_IMPEDIDA",
                    `Conflito em ${o.data}. Nenhuma sessão da série foi criada. Gere uma nova prévia.`,
                  );
                throw e;
              }
            }
            return { id: serie.id };
          },
          { timeout: 30000 },
        );
      } catch (e) {
        return traduzirErroReserva(e);
      }
    },
  };
}
