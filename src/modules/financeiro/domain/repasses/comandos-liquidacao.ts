import { z } from "zod";
import { liquidarDespesaSchema } from "../despesas";
const id = z.uuid().transform((v) => v.toLowerCase());
export const conferirLiquidacaoRepasseSchema = z.strictObject({ profissionalId: id });
export const registrarLiquidacaoRepasseSchema = z.strictObject({
  chavePedido: id,
  profissionalId: id,
  anteriorId: id.nullable(),
  assinaturaConferida: z.string().regex(/^[a-f0-9]{64}$/),
  confirmarLiquidacao: z.literal(true),
  referenciaConferencia: z.string().trim().min(1).max(160),
  compensacao: z
    .strictObject({ confirmar: z.literal(true), motivo: z.string().trim().min(1).max(500) })
    .nullable(),
  pagamento: z
    .strictObject({
      metodo: liquidarDespesaSchema.shape.metodo,
      liquidadoEm: liquidarDespesaSchema.shape.liquidadoEm,
    })
    .nullable(),
});
export const historicoLiquidacoesRepasseSchema = conferirLiquidacaoRepasseSchema.extend({
  depois: z.number().int().min(1).max(2147483647).optional(),
});
export class ConflitoLiquidacaoRepasse extends Error {
  constructor(
    readonly codigo:
      | "CONFERENCIA"
      | "PEDIDO_DIVERGENTE"
      | "SALDO"
      | "COMPENSACAO"
      | "PAGAMENTO"
      | "DATA"
      | "FONTE_REUTILIZADA"
      | "LIMITE_COMPOSICAO",
    mensagem: string,
  ) {
    super(mensagem);
  }
}

export const profissionaisLiquidacaoRepasseSchema = z.strictObject({ depois: id.optional() });
