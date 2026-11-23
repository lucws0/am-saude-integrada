import { z } from "zod";
import type {
  Prisma,
  PrismaClient,
  CompetenciaMensalidade,
} from "../../../../shared/database/generated/prisma/client";
import { autorizar, type Solicitante } from "../../../../shared/auth/policies/servidor";
import { AcessoNegado } from "../../../../shared/auth/policies/erros";
import { travarRazao } from "../recebiveis";
import { AuditoriaFinanceiraIndisponivel } from "../precos";
import { dataFinanceiraNoFuso } from "../../domain/cobrancas";
import {
  competenciaMensalSchema,
  projetarCompetenciaMensalidade,
  ConflitoMensalidade,
} from "../../domain/mensalidades/contrato";
import { planejarRecuperacaoMensalidades } from "../../domain/mensalidades/recuperacao";
const pedidoSchema = z.strictObject({ contratoId: z.uuid(), competencia: competenciaMensalSchema });
const civil = (d: Date) => d.toISOString().slice(0, 10);
function dto(c: CompetenciaMensalidade) {
  return {
    id: c.id,
    contratoId: c.contratoId,
    competencia: c.competencia,
    iniciaEm: civil(c.iniciaEm),
    terminaEm: civil(c.terminaEm),
    vencimento: civil(c.vencimento),
    valorCentavos: c.valorCentavos,
  };
}
async function contexto(tx: Prisma.TransactionClient, ator: Solicitante, contratoId: string) {
  const c = await tx.contratoMensalidade.findFirst({
    where: { id: contratoId, clinicaId: ator.clinicaId },
  });
  if (!c) throw new AcessoNegado();
  const e = await tx.encerramentoMensalidade.findFirst({
    where: { contratoId: c.id, clinicaId: ator.clinicaId },
    select: { encerraEm: true },
  });
  return {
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
  };
}
/** Registro e auditoria são atômicos; não emite cobrança ou processa outbox. */
export async function registrarCompetenciaNaTransacao(
  tx: Prisma.TransactionClient,
  ator: Solicitante,
  entrada: unknown,
) {
  const d = pedidoSchema.parse(entrada);
  await autorizar(tx, ator, "financeiro", "alterar");
  await travarRazao(tx, ator.clinicaId);
  await autorizar(tx, ator, "financeiro", "alterar");
  const ctx = await contexto(tx, ator, d.contratoId);
  const existente = await tx.competenciaMensalidade.findFirst({
    where: { clinicaId: ator.clinicaId, contratoId: d.contratoId, competencia: d.competencia },
  });
  if (existente) return { ...dto(existente), reutilizado: true };
  const p = projetarCompetenciaMensalidade({ ...ctx, competencia: d.competencia });
  if (!p) throw new ConflitoMensalidade("Competência fora da vigência efetiva do contrato.");
  const c = await tx.competenciaMensalidade.create({
    data: {
      clinicaId: ator.clinicaId,
      contratoId: d.contratoId,
      competencia: p.competencia,
      iniciaEm: new Date(p.iniciaEm),
      terminaEm: new Date(p.terminaEm),
      vencimento: new Date(p.vencimento),
      valorCentavos: p.valorCentavos,
      autorId: ator.id,
    },
  });
  try {
    await tx.eventoFinanceiro.create({
      data: {
        clinicaId: ator.clinicaId,
        atorId: ator.id,
        recurso: "competencia_mensalidade",
        registroId: c.id,
        acao: "aplicar",
        correlacaoId: c.id,
      },
    });
  } catch {
    throw new AuditoriaFinanceiraIndisponivel();
  }
  return { ...dto(c), reutilizado: false };
}
export function criarGestaoCompetencias(banco: PrismaClient) {
  return {
    registrar: (ator: Solicitante, entrada: unknown) =>
      banco.$transaction((tx) => registrarCompetenciaNaTransacao(tx, ator, entrada)),
    async recuperar(ator: Solicitante, entrada: unknown) {
      const d = z
        .strictObject({
          contratoId: z.uuid(),
          depois: competenciaMensalSchema.optional(),
          limite: z.number().int().min(1).max(12).default(12),
        })
        .parse(entrada);
      return banco.$transaction(async (tx) => {
        await autorizar(tx, ator, "financeiro", "alterar");
        await travarRazao(tx, ator.clinicaId);
        await autorizar(tx, ator, "financeiro", "alterar");
        const ctx = await contexto(tx, ator, d.contratoId),
          cl = await tx.clinica.findUniqueOrThrow({
            where: { id: ator.clinicaId },
            select: { fusoHorario: true },
          });
        const ateCompetencia = dataFinanceiraNoFuso(new Date(), cl.fusoHorario).slice(0, 7);
        const plano = planejarRecuperacaoMensalidades({
          ...ctx,
          ateCompetencia,
          depois: d.depois,
          limite: d.limite,
        });
        const itens = [];
        for (const competencia of plano.competencias)
          itens.push(
            await registrarCompetenciaNaTransacao(tx, ator, {
              contratoId: d.contratoId,
              competencia,
            }),
          );
        return { itens, proximo: plano.proximo, ateCompetencia };
      });
    },
  };
}
