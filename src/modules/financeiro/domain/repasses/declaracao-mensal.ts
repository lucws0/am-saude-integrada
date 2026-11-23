import { z } from "zod";
import { regraRepasseSchema } from "../precos";
const id = z.uuid().transform((v) => v.toLowerCase());
export const consultarDeclaracaoMensalSchema = z.strictObject({ cobrancaId: id });
export const simularDeclaracaoMensalSchema = consultarDeclaracaoMensalSchema.extend({
  quantidade: z.number().int().min(1).max(1000),
  regra: regraRepasseSchema,
  referenciaFonte: z.string().trim().min(1).max(160),
  referenciaValidacao: z.string().trim().min(1).max(160),
});
export const registrarDeclaracaoMensalSchema = simularDeclaracaoMensalSchema.extend({
  chavePedido: id,
  anteriorId: id.nullable(),
  fonteConferida: z.string().regex(/^[a-f0-9]{64}$/),
  confirmarDeclaracaoAdministrativa: z.literal(true),
});
export const historicoDeclaracaoMensalSchema = consultarDeclaracaoMensalSchema.extend({
  depois: z.number().int().min(1).max(2147483647).optional(),
});
export class ConflitoDeclaracaoMensal extends Error {
  constructor(
    readonly codigo: "FONTE" | "REVISAO" | "PEDIDO_DIVERGENTE" | "SEM_ALTERACAO" | "LIMITE_VERSAO",
    mensagem: string,
  ) {
    super(mensagem);
  }
}
