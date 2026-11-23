import { z } from "zod";
const id = z.uuid().transform((v) => v.toLowerCase());
export const conferirApuracaoRepasseSchema = z.strictObject({ cobrancaId: id });
export const registrarApuracaoRepasseSchema = z.strictObject({
  chavePedido: id,
  cobrancaId: id,
  anteriorId: id.nullable(),
  assinaturaConferida: z.string().regex(/^[a-f0-9]{64}$/),
  confirmarApuracao: z.literal(true),
});
export class ConflitoApuracaoRepasse extends Error {
  constructor(
    readonly codigo: "BASE_INCOMPATIVEL" | "CONFERENCIA" | "SEM_ALTERACAO" | "PEDIDO_DIVERGENTE",
    mensagem: string,
  ) {
    super(mensagem);
  }
}

export const historicoApuracoesRepasseSchema = conferirApuracaoRepasseSchema.extend({
  depois: z.number().int().min(1).optional(),
});
