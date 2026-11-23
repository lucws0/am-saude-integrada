import { z } from "zod";
import { centavosSchema } from "./precos";
const id = z.uuid().transform((s) => s.toLowerCase());
const positivo = centavosSchema.refine((v) => v > 0, "Informe um valor positivo.");
export const metodosPagamento = ["pix", "cartao", "dinheiro", "convenio"] as const;
export const registrarPagamentoSchema = z
  .strictObject({
    chavePedido: id,
    metodo: z.enum(metodosPagamento),
    recebidoEm: z.iso.datetime({ offset: true }).transform((s) => new Date(s).toISOString()),
    valorCentavos: positivo,
    alocacoes: z
      .array(z.strictObject({ cobrancaId: id, valorCentavos: positivo }))
      .min(1)
      .max(20),
  })
  .superRefine((d, c) => {
    if (new Set(d.alocacoes.map((a) => a.cobrancaId)).size !== d.alocacoes.length)
      c.addIssue({
        code: "custom",
        path: ["alocacoes"],
        message: "Uma cobrança não pode aparecer duas vezes.",
      });
    if (d.alocacoes.reduce((s, a) => s + BigInt(a.valorCentavos), 0n) !== BigInt(d.valorCentavos))
      c.addIssue({
        code: "custom",
        path: ["alocacoes"],
        message:
          "O total recebido deve ser alocado integralmente; excesso não vira crédito automático.",
      });
  })
  .transform((d) => ({
    ...d,
    alocacoes: [...d.alocacoes].sort((a, b) => a.cobrancaId.localeCompare(b.cobrancaId)),
  }));
export const estornarPagamentoSchema = z.strictObject({
  pagamentoId: id,
  chavePedido: id,
  motivo: z.enum(["erro_lancamento", "devolucao", "duplicidade"]),
});
export class ConflitoPagamento extends Error {
  constructor(
    readonly codigo: "PEDIDO_DIVERGENTE" | "SALDO" | "DATA" | "JA_ESTORNADO" | "CONCORRENCIA",
    mensagem: string,
  ) {
    super(mensagem);
  }
}
