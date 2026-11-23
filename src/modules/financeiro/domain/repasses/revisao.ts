import { z } from "zod";
import { diferencasDireitosRateio } from "./diferencas";
import { apurarRateioRepasse } from "./rateio";

export class ConflitoRevisaoRateio extends Error {}

const entradaSchema = z.strictObject({ anterior: z.unknown(), atual: z.unknown() });

/**
 * Compara direitos de duas composições no mesmo recebimento líquido.
 * Não aceita direitos pré-calculados nem substitui conferência de fontes/aprovação.
 * Movimentos são compensações de direitos, não estornos de pagamentos ao profissional.
 */
export function compararRevisaoRateio(entrada: unknown) {
  const dados = entradaSchema.parse(entrada);
  const anterior = apurarRateioRepasse(dados.anterior);
  const atual = apurarRateioRepasse(dados.atual);
  if (
    anterior.clinicaId !== atual.clinicaId ||
    anterior.cobrancaId !== atual.cobrancaId ||
    anterior.modalidade !== atual.modalidade
  )
    throw new ConflitoRevisaoRateio("As composições devem pertencer à mesma origem.");
  if (anterior.recebidoAtualCentavos !== atual.recebidoAtualCentavos)
    throw new ConflitoRevisaoRateio(
      "Confira as duas composições no mesmo recebimento líquido antes de revisar.",
    );

  return Object.freeze({
    clinicaId: atual.clinicaId,
    cobrancaId: atual.cobrancaId,
    modalidade: atual.modalidade,
    recebidoCentavos: atual.recebidoAtualCentavos,
    direitoAnteriorCentavos: anterior.direitoAtualCentavos,
    direitoAtualCentavos: atual.direitoAtualCentavos,
    movimentoCentavos: atual.direitoAtualCentavos - anterior.direitoAtualCentavos,
    ...diferencasDireitosRateio(anterior, atual),
  });
}
