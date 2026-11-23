import { z } from "zod";
import { centavosSchema } from "../precos";
import { composicaoCondicoesMensaisSchema } from "./condicoes-mensais";
const id = z.uuid().transform((v) => v.toLowerCase());
export const decisoesComposicaoMensalSchema = z
  .array(
    z.strictObject({
      ordem: z.number().int().min(1).max(1000),
      vinculoId: id.nullable(),
      baseCentavos: centavosSchema,
      comissaoCentavos: centavosSchema,
      elegivel: z.boolean(),
    }),
  )
  .min(1)
  .max(1000)
  .superRefine((itens, ctx) => {
    const ordens = new Set<number>(),
      referencias = new Set<string>();
    for (const u of itens) {
      if (ordens.has(u.ordem) || (u.vinculoId && referencias.has(u.vinculoId)))
        ctx.addIssue({ code: "custom", message: "Unidade ou vínculo mensal repetido." });
      if (u.comissaoCentavos > u.baseCentavos || (!u.vinculoId && u.elegivel))
        ctx.addIssue({
          code: "custom",
          message: "Base, comissão ou elegibilidade mensal incompatível.",
        });
      ordens.add(u.ordem);
      if (u.vinculoId) referencias.add(u.vinculoId);
    }
  })
  .transform((itens) => itens.sort((a, b) => a.ordem - b.ordem));
export const consultarComposicaoMensalSchema = z.strictObject({ cobrancaId: id });
export const simularComposicaoMensalSchema = consultarComposicaoMensalSchema.extend({
  unidades: decisoesComposicaoMensalSchema,
});
export const aprovarComposicaoMensalSchema = simularComposicaoMensalSchema.extend({
  chavePedido: id,
  anteriorId: id.nullable(),
  fonteConferida: z.string().regex(/^[a-f0-9]{64}$/),
  confirmarAprovacao: z.literal(true),
  referenciaValidacao: z.string().trim().min(1).max(160),
});
export const historicoComposicaoMensalSchema = consultarComposicaoMensalSchema.extend({
  depois: z.number().int().min(1).max(2147483647).optional(),
});
export const snapshotComposicaoMensalSchema = composicaoCondicoesMensaisSchema;
export class ConflitoComposicaoMensal extends Error {
  constructor(
    readonly codigo: "FONTE" | "REVISAO" | "PEDIDO_DIVERGENTE" | "SEM_ALTERACAO" | "LIMITE_VERSAO",
    mensagem: string,
  ) {
    super(mensagem);
  }
}
