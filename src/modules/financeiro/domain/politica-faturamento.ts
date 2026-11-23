import { z } from "zod";
export const ativarPoliticaFaturamentoSchema = z.strictObject({
  chavePedido: z.uuid().transform((v) => v.toLowerCase()),
  referenciaConferencia: z
    .string()
    .trim()
    .min(3)
    .max(80)
    .regex(/^[A-Za-z0-9][A-Za-z0-9._:/-]*$/),
  confirmarVinculoObrigatorio: z.literal(true),
});
