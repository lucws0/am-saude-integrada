import { z } from "zod";
import { centavosSchema } from "../precos";
const uuid = z.uuid().transform((v) => v.toLowerCase());
export const conferirCancelamentoAvulsaSchema = z.strictObject({ sessaoId: uuid });
export const aprovarCancelamentoAvulsaSchema = z.strictObject({
  chavePedido: uuid,
  substituiId: uuid.optional(),
  sessaoId: uuid,
  versaoSessao: z.number().int().min(3).max(2147483646),
  valorConferidoCentavos: centavosSchema,
  motivo: z.enum(["erro_emissao", "solicitacao_paciente", "desistencia"]),
  confirmarCancelamento: z.literal(true),
});
export const aplicarCancelamentoAvulsaSchema = z.strictObject({
  chavePedido: uuid,
  aprovacaoId: uuid,
  confirmarCancelamento: z.literal(true),
});
