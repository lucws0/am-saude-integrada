import { z } from "zod";
import { centavosSchema } from "../precos";
import { dataVencimentoSchema } from "../cobrancas";
const uuid = z.uuid().transform((v) => v.toLowerCase());
const pagador = z.discriminatedUnion("tipo", [
  z.strictObject({ tipo: z.literal("paciente") }),
  z.strictObject({ tipo: z.literal("responsavel"), responsavelId: uuid }),
]);
export const conferenciaEmissaoAvulsaSchema = z.strictObject({
  eventoId: uuid,
  pagador,
  vencimento: dataVencimentoSchema,
});
/** Valor conferido é precondição, nunca fonte do valor a cobrar. */
export const emitirAvulsaSchema = conferenciaEmissaoAvulsaSchema.extend({
  chavePedido: uuid,
  versaoSessao: z.number().int().min(2).max(2147483646),
  regraConferidaId: uuid,
  valorConferidoCentavos: centavosSchema,
  confirmarEmissao: z.literal(true),
  confirmarAusenciaCobranca: z.literal(true),
});
