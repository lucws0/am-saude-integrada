import { z } from "zod";
import { centavosSchema } from "./precos";
const id = z.uuid().transform((valor) => valor.toLowerCase());
export const abrirCaixaSchema = z.strictObject({
  chavePedido: id,
  data: z.iso.date(),
  saldoInicialCentavos: centavosSchema,
});
export const consultarCaixaDiaSchema = z.strictObject({ data: z.iso.date().optional() });
export const consultarCaixaSchema = z.strictObject({ caixaId: id });
const conferenciaCaixaSchema = z
  .strictObject({
    chavePedido: id,
    caixaId: id,
    assinaturaConferida: z.string().regex(/^[a-f0-9]{64}$/),
    contadoCentavos: centavosSchema,
    motivoDiferenca: z.string().trim().max(500).nullable(),
    estornosConferidos: z.array(z.strictObject({ estornoId: id, saiuDoCaixa: z.boolean() })),
    confirmarConferencia: z.literal(true),
  })
  .superRefine((pedido, contexto) => {
    if (
      new Set(pedido.estornosConferidos.map((item) => item.estornoId)).size !==
      pedido.estornosConferidos.length
    )
      contexto.addIssue({
        code: "custom",
        path: ["estornosConferidos"],
        message: "Há estornos repetidos na conferência.",
      });
  });
export const fecharCaixaSchema = conferenciaCaixaSchema.transform((pedido) => ({
  ...pedido,
  estornosConferidos: [...pedido.estornosConferidos].sort((a, b) =>
    a.estornoId.localeCompare(b.estornoId),
  ),
}));
export const ajustarFechamentoSchema = conferenciaCaixaSchema
  .safeExtend({
    ultimoAjusteId: id.nullable(),
    motivoAjuste: z.string().trim().min(1).max(500),
  })
  .transform((pedido) => ({
    ...pedido,
    estornosConferidos: [...pedido.estornosConferidos].sort((a, b) =>
      a.estornoId.localeCompare(b.estornoId),
    ),
  }));
export const historicoAjustesCaixaSchema = consultarCaixaSchema.extend({
  depois: z.number().int().min(1).optional(),
});
export class ConflitoCaixa extends Error {
  constructor(
    readonly codigo:
      "PEDIDO_DIVERGENTE" | "DATA" | "JA_ABERTO" | "JA_FECHADO" | "CONFERENCIA" | "DIFERENCA",
    mensagem: string,
  ) {
    super(mensagem);
  }
}
