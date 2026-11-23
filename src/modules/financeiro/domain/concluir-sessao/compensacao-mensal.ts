import { z } from "zod";
const uuid = z.uuid().transform((v) => v.toLowerCase());
export const aprovarCorrecaoMensalSchema = z.strictObject({
  chavePedido: uuid,
  substituiId: uuid.optional(),
  sessaoId: uuid,
  versaoSessao: z.number().int().min(2).max(2147483646),
  destino: z.enum(["faltou", "cancelado", "compareceu"]),
  motivo: z.enum(["erro_registro", "cancelamento_justificado"]),
  manterMensalidade: z.literal(true),
});
export { efeitoCorrecaoCobertura as efeitoCorrecaoMensal } from "./correcao-cobertura";
