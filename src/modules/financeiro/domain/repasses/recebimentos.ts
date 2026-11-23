import { z } from "zod";
import { calcularRepasseCentavos, centavosSchema, regraRepasseSchema } from "../precos";

/** A base e a regra devem vir de um snapshot conferido pelo servidor, nunca do navegador. */
export const apuracaoRepasseRecebidoSchema = z
  .strictObject({
    baseElegivelCentavos: centavosSchema,
    regra: regraRepasseSchema,
    recebidoAnteriorCentavos: centavosSchema,
    recebidoAtualCentavos: centavosSchema,
  })
  .superRefine((pedido, contexto) => {
    for (const campo of ["recebidoAnteriorCentavos", "recebidoAtualCentavos"] as const) {
      if (pedido[campo] > pedido.baseElegivelCentavos)
        contexto.addIssue({
          code: "custom",
          path: [campo],
          message: "O recebido acumulado não pode exceder a base elegível.",
        });
    }
    if (pedido.regra.tipo === "fixo" && pedido.regra.valorCentavos > pedido.baseElegivelCentavos)
      contexto.addIssue({
        code: "custom",
        path: ["regra"],
        message: "Repasse fixo excede a base elegível; confira a regra após descontos.",
      });
  });

/**
 * Apuração pura: direito acumulado = arredondar(comissão total × recebido / base).
 * O movimento é a diferença de direitos, não a comissão arredondada de cada pagamento.
 * A persistência deve garantir unicidade, ordem e autorização antes de registrar qualquer efeito.
 */
export function apurarRepasseRecebido(entrada: unknown) {
  const pedido = apuracaoRepasseRecebidoSchema.parse(entrada);
  const comissaoTotalCentavos = calcularRepasseCentavos(pedido.baseElegivelCentavos, pedido.regra);
  const base = BigInt(pedido.baseElegivelCentavos),
    comissao = BigInt(comissaoTotalCentavos);
  const direito = (recebido: number) =>
    base === 0n ? 0 : Number((2n * comissao * BigInt(recebido) + base) / (2n * base));
  const direitoAnteriorCentavos = direito(pedido.recebidoAnteriorCentavos);
  const direitoAtualCentavos = direito(pedido.recebidoAtualCentavos);
  return Object.freeze({
    comissaoTotalCentavos,
    direitoAnteriorCentavos,
    direitoAtualCentavos,
    movimentoCentavos: direitoAtualCentavos - direitoAnteriorCentavos,
  });
}
