import { z } from "zod";
import type { Prisma, PrismaClient } from "../../../shared/database/generated/prisma/client";
import { autorizar, type Solicitante } from "../../../shared/auth/policies/servidor";
import { AcessoNegado } from "../../../shared/auth/policies/erros";
import { filtroLeituraPrisma } from "../../../shared/auth/policies/filtros";
import { carregarChaveiro, type ChaveiroClinico } from "../../../shared/crypto/campos";
import {
  criarEsperaSchema,
  alterarEsperaSchema,
  converterEsperaSchema,
  listaEsperaSchema,
  preferenciasEsperaSchema,
  cabeNaPreferencia,
} from "../domain/apoio";
import { ErroAgenda } from "../domain/configuracao";
import { dataCivil } from "../../pacientes/domain/datas";
import {
  iniciarComando,
  concluirComando,
  eventoApoio,
  ausenteApoio,
  filtroEspera,
  carregarEspera,
} from "./apoio-comum";
import { agendarNaTransacao } from "./sessoes";
import { prepararDadosSessao } from "./preparar-sessao";
import { traduzirErroReserva } from "../infrastructure/reservas-postgres";
type Destino = {
  pacienteId: string;
  profissionalId: string;
  servicoId: string;
  modalidade: string;
};
async function validarDestino(tx: Prisma.TransactionClient, ator: Solicitante, d: Destino) {
  const escopo = await autorizar(tx, ator, "agenda", "criar");
  if (escopo.proprioProfissional && d.profissionalId !== escopo.profissionalId)
    throw new AcessoNegado();
  await tx.$queryRaw`SELECT id FROM "Clinica" WHERE id=${ator.clinicaId}::uuid FOR SHARE`;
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
    throw ausenteApoio();
  const servico = await tx.servico.findFirst({
    where: { id: d.servicoId, clinicaId: ator.clinicaId, ativo: true },
    select: { especialidade: true, modalidade: true },
  });
  if (!servico || (servico.modalidade !== "ambas" && servico.modalidade !== d.modalidade))
    throw new ErroAgenda(
      400,
      "SERVICO_INDISPONIVEL",
      "Selecione um serviço ativo compatível com a modalidade.",
    );
  const profissional = await tx.profissional.findFirst({
    where: {
      id: d.profissionalId,
      clinicaId: ator.clinicaId,
      ativo: true,
      habilitacoes: {
        some: {
          ativo: true,
          especialidade: servico.especialidade as "psicologia" | "fisioterapia",
          conselho: servico.especialidade === "psicologia" ? "CRP" : "CREFITO",
        },
      },
    },
    select: {
      usuario: {
        select: {
          ativo: true,
          desativadoEm: true,
          perfis: { select: { perfil: { select: { codigo: true } } } },
        },
      },
    },
  });
  if (
    !profissional ||
    (escopo.proprioProfissional &&
      !escopo.especialidades.includes(servico.especialidade as "psicologia" | "fisioterapia"))
  )
    throw new AcessoNegado();
  const perfil = servico.especialidade === "psicologia" ? "psicologo" : "fisioterapeuta";
  if (
    profissional.usuario &&
    (!profissional.usuario.ativo ||
      profissional.usuario.desativadoEm ||
      !profissional.usuario.perfis.some((p) => p.perfil.codigo === perfil))
  )
    throw new ErroAgenda(
      400,
      "PROFISSIONAL_INDISPONIVEL",
      "A conta do profissional não está habilitada para o serviço.",
    );
  const agora = new Date();
  if (
    !(await tx.vinculoAssistencial.findFirst({
      where: {
        clinicaId: ator.clinicaId,
        pacienteId: d.pacienteId,
        profissionalId: d.profissionalId,
        ativo: true,
        finalidade: "assistencia",
        iniciaEm: { lte: agora },
        OR: [{ encerraEm: null }, { encerraEm: { gt: agora } }],
      },
      select: { id: true },
    }))
  )
    throw new ErroAgenda(
      400,
      "VINCULO_INELEGIVEL",
      "Cadastre um vínculo assistencial ativo antes de incluir ou converter a espera.",
    );
}
async function validarPrazo(
  tx: Prisma.TransactionClient,
  ator: Solicitante,
  preferencias: z.infer<typeof preferenciasEsperaSchema>,
) {
  const c = await tx.clinica.findUniqueOrThrow({
    where: { id: ator.clinicaId },
    select: { fusoHorario: true },
  });
  if (preferencias.ate && preferencias.ate < dataCivil(new Date(), c.fusoHorario))
    throw new ErroAgenda(400, "PREFERENCIA_EXPIRADA", "A data limite da preferência já passou.");
}
const estado = (e: { status: string; prioridade: number; preferencias: Prisma.JsonValue }) => ({
  status: e.status,
  prioridade: e.prioridade,
  preferencias: preferenciasEsperaSchema.parse(e.preferencias),
});
export function criarGestaoEspera(
  banco: PrismaClient,
  obterChaves: () => ChaveiroClinico = carregarChaveiro,
) {
  return {
    async criar(ator: Solicitante, entrada: unknown) {
      const d = criarEsperaSchema.parse(entrada);
      try {
        return await banco.$transaction(async (tx) => {
          await validarDestino(tx, ator, d);
          const c = await iniciarComando(tx, ator, d.chavePedido, { acao: "criar_espera", ...d });
          if (c.anterior) return c.anterior;
          await validarPrazo(tx, ator, d.preferencias);
          const e = await tx.entradaEspera.create({
            data: {
              clinicaId: ator.clinicaId,
              pacienteId: d.pacienteId,
              profissionalId: d.profissionalId,
              servicoId: d.servicoId,
              modalidade: d.modalidade,
              prioridade: d.prioridade,
              preferencias: d.preferencias,
              criadoPorId: ator.id,
            },
          });
          await eventoApoio(tx, ator, "espera", e.id, 1, "criar", { depois: estado(e) });
          return concluirComando(tx, ator, d.chavePedido, c.pedidoHash, {
            id: e.id,
            versao: 1,
            sessaoId: null,
          });
        });
      } catch (e) {
        return traduzirErroReserva(e);
      }
    },
    async alterar(ator: Solicitante, entrada: unknown) {
      const d = alterarEsperaSchema.parse(entrada);
      try {
        return await banco.$transaction(async (tx) => {
          await autorizar(tx, ator, "agenda", "alterar");
          const c = await iniciarComando(tx, ator, d.chavePedido, { acao: "alterar_espera", ...d });
          const e = await carregarEspera(tx, ator, d.id, true);
          if (c.anterior) return c.anterior;
          if (e.versao !== d.versao)
            throw new ErroAgenda(
              409,
              "VERSAO_DESATUALIZADA",
              "A espera foi alterada. Atualize a lista antes de salvar.",
            );
          if (!["aguardando", "contatado"].includes(e.status))
            throw new ErroAgenda(
              409,
              "ESPERA_ENCERRADA",
              "A espera já foi convertida ou cancelada.",
            );
          if (
            d.preferencias &&
            JSON.stringify(d.preferencias) !==
              JSON.stringify(preferenciasEsperaSchema.parse(e.preferencias))
          )
            await validarPrazo(tx, ator, d.preferencias);
          const novo = {
            status: d.status ?? e.status,
            prioridade: d.prioridade ?? e.prioridade,
            preferencias: d.preferencias ?? preferenciasEsperaSchema.parse(e.preferencias),
          };
          if (JSON.stringify(novo) === JSON.stringify(estado(e)))
            throw new ErroAgenda(
              400,
              "SEM_ALTERACAO",
              "Altere status, prioridade ou preferências.",
            );
          const atualizado = await tx.entradaEspera.update({
            where: { id: e.id, versao: e.versao },
            data: { ...novo, versao: { increment: 1 } },
          });
          await eventoApoio(tx, ator, "espera", e.id, atualizado.versao, "alterar", {
            antes: estado(e),
            depois: estado(atualizado),
            motivo: d.motivo,
          });
          return concluirComando(tx, ator, d.chavePedido, c.pedidoHash, {
            id: e.id,
            versao: atualizado.versao,
            sessaoId: null,
          });
        });
      } catch (e) {
        return traduzirErroReserva(e);
      }
    },
    async converter(ator: Solicitante, entrada: unknown) {
      const d = converterEsperaSchema.parse(entrada);
      try {
        return await banco.$transaction(
          async (tx) => {
            await autorizar(tx, ator, "agenda", "alterar");
            const c = await iniciarComando(tx, ator, d.chavePedido, {
              acao: "converter_espera",
              ...d,
            });
            const e = await carregarEspera(tx, ator, d.id, true);
            await validarDestino(tx, ator, e);
            if (c.anterior) return c.anterior;
            if (e.versao !== d.versao)
              throw new ErroAgenda(
                409,
                "VERSAO_DESATUALIZADA",
                "A espera foi alterada. Atualize os dados antes de converter.",
              );
            if (!["aguardando", "contatado"].includes(e.status))
              throw new ErroAgenda(
                409,
                "ESPERA_ENCERRADA",
                "A espera já foi convertida ou cancelada.",
              );
            const snapshot = await prepararDadosSessao(tx, ator, {
              profissionalId: e.profissionalId,
              servicoId: e.servicoId,
              modalidade: e.modalidade,
              salaId: d.salaId,
              inicio: d.inicio,
              duracaoMin: d.duracaoMin,
              motivoExcecao: d.motivoExcecao,
            });
            if (
              !cabeNaPreferencia(
                e.preferencias,
                snapshot.inicio,
                snapshot.fim,
                snapshot.fusoHorario,
              )
            )
              throw new ErroAgenda(
                400,
                "FORA_PREFERENCIA",
                "O horário completo deve caber nas preferências da espera. Ajuste a preferência antes de converter.",
              );
            // A chave da sessão é própria; a idempotência do comando protege toda a conversão.
            const { randomUUID } = await import("node:crypto");
            const s = await agendarNaTransacao(
              tx,
              ator,
              {
                chavePedido: randomUUID(),
                pacienteId: e.pacienteId,
                profissionalId: e.profissionalId,
                servicoId: e.servicoId,
                modalidade: e.modalidade,
                inicio: d.inicio,
                salaId: d.salaId,
                duracaoMin: d.duracaoMin,
                linkTeleatendimento: d.linkTeleatendimento,
                motivoExcecao: d.motivoExcecao,
              },
              obterChaves,
            );
            const atualizado = await tx.entradaEspera.update({
              where: { id: e.id, versao: e.versao },
              data: { status: "convertido", sessaoId: s.id, versao: { increment: 1 } },
            });
            await eventoApoio(tx, ator, "espera", e.id, atualizado.versao, "converter", {
              antes: estado(e),
              depois: estado(atualizado),
              motivo: d.motivo,
            });
            return concluirComando(tx, ator, d.chavePedido, c.pedidoHash, {
              id: e.id,
              versao: atualizado.versao,
              sessaoId: s.id,
            });
          },
          { timeout: 15000 },
        );
      } catch (e) {
        return traduzirErroReserva(e);
      }
    },
    async listar(ator: Solicitante, entrada: unknown) {
      const d = listaEsperaSchema.parse(entrada);
      return banco.$transaction(async (tx) => {
        const filtro = await filtroEspera(tx, ator, "listar");
        const where: Prisma.EntradaEsperaWhereInput = {
          AND: [
            filtro,
            d.status === "abertas"
              ? { status: { in: ["aguardando", "contatado"] } }
              : d.status === "todas"
                ? {}
                : { status: d.status },
          ],
        };
        let pagina: Prisma.EntradaEsperaWhereInput = {};
        if (d.depois) {
          const cursor = await tx.entradaEspera.findFirst({
            where: { AND: [where, { id: d.depois }] },
            select: { prioridade: true, criadoEm: true, id: true },
          });
          if (!cursor)
            throw new ErroAgenda(
              409,
              "LISTA_ALTERADA",
              "A lista mudou. Recarregue antes de continuar.",
            );
          pagina = {
            OR: [
              { prioridade: { lt: cursor.prioridade } },
              { prioridade: cursor.prioridade, criadoEm: { gt: cursor.criadoEm } },
              { prioridade: cursor.prioridade, criadoEm: cursor.criadoEm, id: { gt: cursor.id } },
            ],
          };
        }
        const rows = await tx.entradaEspera.findMany({
          where: { AND: [where, pagina] },
          orderBy: [{ prioridade: "desc" }, { criadoEm: "asc" }, { id: "asc" }],
          take: 21,
          select: {
            id: true,
            status: true,
            prioridade: true,
            preferencias: true,
            modalidade: true,
            sessaoId: true,
            versao: true,
            criadoEm: true,
            paciente: { select: { nome: true, nomeSocial: true } },
            profissional: { select: { nome: true } },
            servico: { select: { nome: true } },
          },
        });
        return {
          depois: rows.length > 20 ? rows[19].id : null,
          itens: rows.slice(0, 20).map((e) => ({
            id: e.id,
            status: e.status,
            prioridade: e.prioridade,
            preferencias: preferenciasEsperaSchema.parse(e.preferencias),
            modalidade: e.modalidade,
            sessaoId: e.sessaoId,
            versao: e.versao,
            criadoEm: e.criadoEm.toISOString(),
            pacienteNome: e.paciente.nomeSocial || e.paciente.nome,
            profissionalNome: e.profissional.nome,
            servicoNome: e.servico.nome,
          })),
        };
      });
    },
  };
}
export type ListaEspera = Awaited<ReturnType<ReturnType<typeof criarGestaoEspera>["listar"]>>;
