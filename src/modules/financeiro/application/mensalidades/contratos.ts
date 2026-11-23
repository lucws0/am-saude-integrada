import { createHash } from "node:crypto";
import { z } from "zod";
import type { Prisma, PrismaClient } from "../../../../shared/database/generated/prisma/client";
import { autorizar, type Solicitante } from "../../../../shared/auth/policies/servidor";
import { AcessoNegado } from "../../../../shared/auth/policies/erros";
import { contextoPaciente, contextoServico } from "../cobrancas";
import { travarRazao } from "../recebiveis";
import { AuditoriaFinanceiraIndisponivel } from "../precos";
import { dataFinanceiraNoFuso } from "../../domain/cobrancas";
import {
  criarMensalidadeSchema,
  encerrarMensalidadeSchema,
  conferirInicioMensalidade,
  conferirEncerramentoMensalidade,
  projetarCompetenciaMensalidade,
  ConflitoMensalidade,
} from "../../domain/mensalidades/contrato";
const hash = (d: unknown) => createHash("sha256").update(JSON.stringify(d)).digest("hex");
const civil = (d: Date) => d.toISOString().slice(0, 10);
async function hoje(tx: Prisma.TransactionClient, ator: Solicitante) {
  const c = await tx.clinica.findUniqueOrThrow({
    where: { id: ator.clinicaId },
    select: { fusoHorario: true },
  });
  return dataFinanceiraNoFuso(new Date(), c.fusoHorario);
}
async function auditar(
  tx: Prisma.TransactionClient,
  ator: Solicitante,
  registroId: string,
  correlacaoId: string,
) {
  try {
    await tx.eventoFinanceiro.create({
      data: {
        clinicaId: ator.clinicaId,
        atorId: ator.id,
        recurso: "mensalidade",
        registroId,
        acao: "aplicar",
        correlacaoId,
      },
    });
  } catch {
    throw new AuditoriaFinanceiraIndisponivel();
  }
}
export async function consultarMensalidadeSessaoNaTransacao(
  tx: Prisma.TransactionClient,
  ator: Solicitante,
  sessaoId: string,
) {
  await autorizar(tx, ator, "financeiro", "ler");
  await travarRazao(tx, ator.clinicaId);
  await autorizar(tx, ator, "financeiro", "ler");
  const s = await tx.sessao.findFirst({
    where: { id: sessaoId, clinicaId: ator.clinicaId },
    select: { pacienteId: true, profissionalId: true, servicoId: true, inicio: true },
  });
  if (!s) throw new AcessoNegado();
  const cl = await tx.clinica.findUniqueOrThrow({
    where: { id: ator.clinicaId },
    select: { fusoHorario: true },
  });
  const dia = dataFinanceiraNoFuso(s.inicio, cl.fusoHorario);
  const contratos = await tx.contratoMensalidade.findMany({
    where: {
      clinicaId: ator.clinicaId,
      pacienteId: s.pacienteId,
      profissionalId: s.profissionalId,
      servicoId: s.servicoId,
      iniciaEm: { lte: new Date(dia) },
      OR: [{ terminaEm: null }, { terminaEm: { gte: new Date(dia) } }],
    },
  });
  const encerramentos = await tx.encerramentoMensalidade.findMany({
    where: { clinicaId: ator.clinicaId, contratoId: { in: contratos.map((c) => c.id) } },
    select: { contratoId: true, encerraEm: true },
  });
  const coberturas = contratos.flatMap((c) => {
    const e = encerramentos.find((v) => v.contratoId === c.id);
    const projecao = projetarCompetenciaMensalidade({
      contrato: {
        id: c.id,
        clinicaId: c.clinicaId,
        pacienteId: c.pacienteId,
        profissionalId: c.profissionalId,
        servicoId: c.servicoId,
        valorMensalCentavos: c.valorMensalCentavos,
        diaVencimento: c.diaVencimento,
        iniciaEm: civil(c.iniciaEm),
        terminaEm: c.terminaEm ? civil(c.terminaEm) : null,
      },
      encerramentoEm: e ? civil(e.encerraEm) : null,
      competencia: dia.slice(0, 7),
    });
    return projecao ? [projecao] : [];
  });
  if (coberturas.length > 1)
    throw new ConflitoMensalidade("Coberturas de mensalidade divergentes. Solicite conciliação.");
  return coberturas.at(0) ?? null;
}
export function criarGestaoMensalidades(banco: PrismaClient) {
  return {
    async criar(ator: Solicitante, entrada: unknown) {
      const d = criarMensalidadeSchema.parse(entrada),
        pedidoHash = hash(d);
      return banco.$transaction(async (tx) => {
        await autorizar(tx, ator, "financeiro", "alterar");
        await travarRazao(tx, ator.clinicaId);
        await autorizar(tx, ator, "financeiro", "alterar");
        const anterior = await tx.contratoMensalidade.findFirst({
          where: { clinicaId: ator.clinicaId, autorId: ator.id, chavePedido: d.chavePedido },
        });
        if (anterior) {
          if (anterior.pedidoHash !== pedidoHash)
            throw new ConflitoMensalidade("Solicitação já utilizada com outro contrato.");
          return { id: anterior.id, reutilizado: true };
        }
        conferirInicioMensalidade(d.iniciaEm, await hoje(tx, ator));
        const responsavelId = d.pagador.tipo === "responsavel" ? d.pagador.responsavelId : null;
        await contextoPaciente(tx, ator, d.pacienteId, responsavelId);
        await contextoServico(tx, ator, d.servicoId, d.profissionalId);
        if (
          !(await tx.servico.findFirst({
            where: { id: d.servicoId, clinicaId: ator.clinicaId, especialidade: "psicologia" },
            select: { id: true },
          }))
        )
          throw new AcessoNegado();
        const candidatos = await tx.contratoMensalidade.findMany({
          where: {
            clinicaId: ator.clinicaId,
            pacienteId: d.pacienteId,
            profissionalId: d.profissionalId,
            servicoId: d.servicoId,
          },
          select: { id: true, iniciaEm: true, terminaEm: true },
        });
        const fins = await tx.encerramentoMensalidade.findMany({
          where: { contratoId: { in: candidatos.map((c) => c.id) }, clinicaId: ator.clinicaId },
        });
        if (
          candidatos.some((c) => {
            const e = fins.find((v) => v.contratoId === c.id)?.encerraEm;
            const fim = c.terminaEm && e ? (c.terminaEm < e ? c.terminaEm : e) : (c.terminaEm ?? e);
            return (
              (!fim || civil(fim) >= d.iniciaEm) &&
              (!d.terminaEm || civil(c.iniciaEm) <= d.terminaEm) &&
              (!fim || fim >= c.iniciaEm)
            );
          })
        )
          throw new ConflitoMensalidade("Já existe mensalidade para esse atendimento no período.");
        const { pagador: _pagador, ...dados } = d;
        void _pagador;
        const c = await tx.contratoMensalidade.create({
          data: {
            ...dados,
            iniciaEm: new Date(d.iniciaEm),
            terminaEm: d.terminaEm ? new Date(d.terminaEm) : null,
            clinicaId: ator.clinicaId,
            autorId: ator.id,
            responsavelId,
            pedidoHash,
          },
        });
        await auditar(tx, ator, c.id, d.chavePedido);
        return { id: c.id, reutilizado: false };
      });
    },
    async encerrar(ator: Solicitante, entrada: unknown) {
      const d = encerrarMensalidadeSchema.parse(entrada),
        pedidoHash = hash(d);
      return banco.$transaction(async (tx) => {
        await autorizar(tx, ator, "financeiro", "alterar");
        await travarRazao(tx, ator.clinicaId);
        await autorizar(tx, ator, "financeiro", "alterar");
        const anterior = await tx.encerramentoMensalidade.findFirst({
          where: { clinicaId: ator.clinicaId, autorId: ator.id, chavePedido: d.chavePedido },
        });
        if (anterior) {
          if (anterior.pedidoHash !== pedidoHash)
            throw new ConflitoMensalidade("Solicitação já utilizada com outro encerramento.");
          return { id: anterior.id, reutilizado: true };
        }
        const c = await tx.contratoMensalidade.findFirst({
          where: { id: d.contratoId, clinicaId: ator.clinicaId },
        });
        if (!c) throw new AcessoNegado();
        if (await tx.encerramentoMensalidade.findUnique({ where: { contratoId: c.id } }))
          throw new ConflitoMensalidade("Contrato já encerrado.");
        conferirEncerramentoMensalidade({
          iniciaEm: civil(c.iniciaEm),
          terminaEm: c.terminaEm ? civil(c.terminaEm) : null,
          encerraEm: d.encerraEm,
          hoje: await hoje(tx, ator),
        });
        const e = await tx.encerramentoMensalidade.create({
          data: {
            ...d,
            encerraEm: new Date(d.encerraEm),
            clinicaId: ator.clinicaId,
            autorId: ator.id,
            pedidoHash,
          },
        });
        await auditar(tx, ator, c.id, d.chavePedido);
        return { id: e.id, reutilizado: false };
      });
    },
    async cobertura(ator: Solicitante, entrada: unknown) {
      const d = z.strictObject({ sessaoId: z.uuid() }).parse(entrada);
      return banco.$transaction((tx) =>
        consultarMensalidadeSessaoNaTransacao(tx, ator, d.sessaoId),
      );
    },
  };
}
