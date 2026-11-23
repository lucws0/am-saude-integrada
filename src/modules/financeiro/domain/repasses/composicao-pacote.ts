import { z } from "zod";
import { centavosSchema } from "../precos";
import { apurarRateioRepasse } from "./rateio";
const id = z.uuid().transform((v) => v.toLowerCase());
export const decisoesComposicaoPacoteSchema = z
  .array(
    z.strictObject({
      ordem: z.number().int().min(1).max(500),
      vinculoId: id.nullable(),
      elegivel: z.boolean(),
    }),
  )
  .min(1)
  .max(500)
  .superRefine((itens, ctx) => {
    const ordens = new Set<number>(),
      referencias = new Set<string>();
    for (const u of itens) {
      if (ordens.has(u.ordem) || (u.vinculoId && referencias.has(u.vinculoId)))
        ctx.addIssue({ code: "custom", message: "Há unidades ou vínculos repetidos." });
      ordens.add(u.ordem);
      if (u.vinculoId) referencias.add(u.vinculoId);
      if (!u.vinculoId && u.elegivel)
        ctx.addIssue({ code: "custom", message: "Unidade sem vínculo não pode ser elegível." });
    }
  })
  .transform((itens) => itens.sort((a, b) => a.ordem - b.ordem));
export const consultarComposicaoPacoteSchema = z.strictObject({ cobrancaId: id });
export const simularComposicaoPacoteSchema = consultarComposicaoPacoteSchema.extend({
  unidades: decisoesComposicaoPacoteSchema,
});
export const aprovarComposicaoPacoteSchema = consultarComposicaoPacoteSchema.extend({
  chavePedido: id,
  anteriorId: id.nullable(),
  fonteConferida: z.string().regex(/^[a-f0-9]{64}$/),
  confirmarAprovacao: z.literal(true),
  referenciaValidacao: z.string().trim().min(1).max(160),
  unidades: decisoesComposicaoPacoteSchema,
});
export const historicoComposicaoPacoteSchema = consultarComposicaoPacoteSchema.extend({
  depois: z.number().int().min(1).max(2147483647).optional(),
});
export const snapshotComposicaoPacoteSchema = z.strictObject({
  formato: z.literal(1),
  modalidade: z.literal("pacote"),
  metodoRateio: z.literal("maiores_medias_v1"),
  clinicaId: id,
  cobrancaId: id,
  pacoteId: id,
  politicaId: id,
  versaoPolitica: z.number().int().positive(),
  snapshotPrecoId: id,
  baseTotalCentavos: centavosSchema,
  comissaoTotalCentavos: centavosSchema,
  recebidoCentavos: centavosSchema,
  sequenciaRazao: z.number().int().min(0),
  unidades: z
    .array(
      z.strictObject({
        id,
        ordem: z.number().int().min(1).max(500),
        vinculoId: id.nullable(),
        sessaoId: id.nullable(),
        versaoSessao: z.number().int().positive().nullable(),
        profissionalId: id.nullable(),
        baseCentavos: centavosSchema,
        comissaoCentavos: centavosSchema,
        elegivel: z.boolean(),
      }),
    )
    .min(1)
    .max(500),
});
export function entradaRateioComposicaoPacote(entrada: unknown, recebido?: number) {
  const s = snapshotComposicaoPacoteSchema.parse(entrada);
  return {
    clinicaId: s.clinicaId,
    cobrancaId: s.cobrancaId,
    modalidade: s.modalidade,
    politicaId: s.politicaId,
    versaoPolitica: s.versaoPolitica,
    metodoRateio: s.metodoRateio,
    baseTotalCentavos: s.baseTotalCentavos,
    comissaoTotalCentavos: s.comissaoTotalCentavos,
    recebidoAnteriorCentavos: 0,
    recebidoAtualCentavos: recebido ?? s.recebidoCentavos,
    unidades: s.unidades.map((u) => ({
      id: u.id,
      profissionalId: u.profissionalId,
      baseCentavos: u.baseCentavos,
      comissaoCentavos: u.comissaoCentavos,
      elegivelAnterior: false,
      elegivelAtual: u.elegivel,
    })),
  };
}
export const calcularComposicaoPacote = (s: unknown) =>
  apurarRateioRepasse(entradaRateioComposicaoPacote(s));
export class ConflitoComposicaoPacote extends Error {
  constructor(
    readonly codigo: "FONTE" | "REVISAO" | "PEDIDO_DIVERGENTE" | "SEM_ALTERACAO" | "LIMITE_VERSAO",
    mensagem: string,
  ) {
    super(mensagem);
  }
}
