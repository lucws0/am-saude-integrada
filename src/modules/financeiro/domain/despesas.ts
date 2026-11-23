import { z } from "zod";
import { centavosSchema } from "./precos";

const id = z.uuid().transform((valor) => valor.toLowerCase());
export const criarDespesaSchema = z.strictObject({
  chavePedido: id,
  descricao: z.string().trim().min(1).max(160),
  favorecidoNome: z.string().trim().min(1).max(150),
  valorCentavos: centavosSchema.refine((valor) => valor > 0, "Informe um valor positivo."),
  vencimento: z.iso.date(),
});
export const liquidarDespesaSchema = z.strictObject({
  chavePedido: id,
  despesaId: id,
  metodo: z.enum(["dinheiro", "pix", "cartao", "transferencia", "boleto"]),
  liquidadoEm: z.iso.datetime({ offset: true }).transform((valor) => new Date(valor).toISOString()),
});
export const consultarDespesaSchema = z.strictObject({ despesaId: id });

export const listarDespesasSchema = z.strictObject({ depois: id.optional() });

export class ConflitoDespesa extends Error {
  constructor(
    readonly codigo: "PEDIDO_DIVERGENTE" | "JA_LIQUIDADA" | "DATA",
    mensagem: string,
  ) {
    super(mensagem);
  }
}
