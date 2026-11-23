import { z } from "zod";

const uuid = z.uuid().transform((v) => v.toLowerCase());
/** Referências conferidas; identidade, cobertura e valores sempre vêm do banco. */
export const vinculoAvulsoSchema = z.strictObject({
  eventoId: uuid,
  itemCobrancaId: uuid,
  versaoSessao: z.number().int().min(2).max(2147483646),
  chavePedido: uuid,
  motivo: z.literal("cobranca_manual_correspondente"),
  confirmarVinculo: z.literal(true),
});
