import { z } from "zod";
const id = z.uuid().transform((v) => v.toLowerCase());
export const executarReversaoSchema = z.strictObject({
  propostaAprovadaId: id,
  chavePedido: id,
  fonteAtualHash: z.string().regex(/^[a-f0-9]{64}$/),
  confirmarReversaoContabil: z.literal(true),
  aprovacaoRessarcimentoId: id.optional(),
});
export const conferirExecucaoSchema = z.strictObject({ propostaAprovadaId: id });
export const itensExecucaoSchema = z
  .array(
    z.strictObject({
      alocacaoId: id,
      cobrancaId: id,
      valorCentavos: z.number().int().positive().max(2147483647),
      limiteLiquidoCentavos: z.number().int().positive().max(2147483647),
    }),
  )
  .min(1)
  .max(500);
export class ConflitoExecucaoReversao extends Error {
  constructor(
    readonly codigo:
      "FONTE_OBSOLETA" | "PROPOSTA" | "PEDIDO_DIVERGENTE" | "POLITICA_COMERCIAL" | "CONCORRENCIA",
    mensagem: string,
  ) {
    super(mensagem);
  }
}
export function conferirItensExecucao(itens: unknown, totalCentavos: number) {
  const linhas = itensExecucaoSchema.parse(itens);
  if (
    new Set(linhas.map((i) => i.alocacaoId)).size !== linhas.length ||
    !Number.isSafeInteger(totalCentavos) ||
    linhas.reduce((s, i) => s + BigInt(i.valorCentavos), 0n) !== BigInt(totalCentavos) ||
    linhas.some((i) => i.valorCentavos > i.limiteLiquidoCentavos)
  )
    throw new ConflitoExecucaoReversao(
      "PROPOSTA",
      "Plano não conserva os limites e a soma por alocação.",
    );
  return linhas;
}
