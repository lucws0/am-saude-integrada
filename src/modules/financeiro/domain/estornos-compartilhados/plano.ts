import { createHash } from "node:crypto";
import { z } from "zod";

const centavos = z.number().int().positive().max(2147483647);
export const pedidoSchema = z.strictObject({
  pagamentoId: z.uuid(),
  chavePedido: z.uuid(),
  motivo: z.enum(["erro_alocacao", "devolucao_solicitada"]),
  alocacoes: z
    .array(z.strictObject({ alocacaoId: z.uuid(), valorCentavos: centavos }))
    .min(1)
    .max(500),
});
export const aprovarSchema = z.strictObject({
  id: z.uuid(),
  versao: z.literal(1),
  chavePedido: z.uuid(),
});
export type Fonte = {
  pagamentoId: string;
  valorCentavos: number;
  estornado: boolean;
  alocacoes: { id: string; cobrancaId: string; valorCentavos: number; estornadoCentavos: number }[];
  evidencias: unknown;
};
export class ConflitoEstornoCompartilhado extends Error {}
export const assinatura = (valor: unknown) =>
  createHash("sha256").update(JSON.stringify(valor)).digest("hex");
export function planejar(fonte: Fonte, entrada: unknown) {
  const pedido = pedidoSchema.parse(entrada);
  if (fonte.pagamentoId !== pedido.pagamentoId || fonte.estornado || fonte.alocacoes.length < 2)
    throw new ConflitoEstornoCompartilhado("Pagamento indisponível para plano compartilhado.");
  const ids = new Set<string>();
  let recebido = 0;
  for (const a of fonte.alocacoes) {
    if (
      ids.has(a.id) ||
      !Number.isSafeInteger(a.valorCentavos) ||
      a.valorCentavos <= 0 ||
      !Number.isSafeInteger(a.estornadoCentavos) ||
      a.estornadoCentavos < 0 ||
      a.estornadoCentavos > a.valorCentavos
    )
      throw new ConflitoEstornoCompartilhado("Fonte inconsistente.");
    ids.add(a.id);
    recebido += a.valorCentavos;
  }
  if (!Number.isSafeInteger(recebido) || recebido !== fonte.valorCentavos)
    throw new ConflitoEstornoCompartilhado("Alocações não conciliam com o pagamento.");
  const selecionadas = new Set<string>();
  const itens = pedido.alocacoes
    .map((item) => {
      const a = fonte.alocacoes.find((a) => a.id === item.alocacaoId);
      if (
        !a ||
        selecionadas.has(item.alocacaoId) ||
        item.valorCentavos > a.valorCentavos - a.estornadoCentavos
      )
        throw new ConflitoEstornoCompartilhado("Alocação inválida ou limite líquido excedido.");
      selecionadas.add(item.alocacaoId);
      return {
        ...item,
        cobrancaId: a.cobrancaId,
        limiteLiquidoCentavos: a.valorCentavos - a.estornadoCentavos,
      };
    })
    .sort((a, b) => a.alocacaoId.localeCompare(b.alocacaoId));
  const totalCentavos = itens.reduce((s, a) => s + a.valorCentavos, 0);
  if (!Number.isSafeInteger(totalCentavos) || totalCentavos > fonte.valorCentavos)
    throw new ConflitoEstornoCompartilhado("Total inválido.");
  return {
    formato: 1,
    estado: "solicitado",
    efeitoMonetario: false,
    fonteHash: assinatura(fonte),
    totalCentavos,
    itens,
  } as const;
}
