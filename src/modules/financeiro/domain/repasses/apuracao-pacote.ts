import { z } from "zod";
import { centavosSchema } from "../precos";
import { snapshotComposicaoPacoteSchema, calcularComposicaoPacote } from "./composicao-pacote";
import { diferencasDireitosRateio } from "./diferencas";
const id = z.uuid().transform((v) => v.toLowerCase());
const diferenca = z.number().int().min(-999999999).max(999999999);
const direitos = {
  direitoAnteriorCentavos: centavosSchema,
  direitoAtualCentavos: centavosSchema,
  movimentoCentavos: diferenca,
};
export const transicaoApuracaoPacoteSchema = z.strictObject({
  clinicaId: id,
  cobrancaId: id,
  pacoteId: id,
  recebidoAnteriorCentavos: centavosSchema,
  recebidoAtualCentavos: centavosSchema,
  ...direitos,
  unidades: z.array(z.strictObject({ unidadeId: id, profissionalId: id, ...direitos })).max(1000),
  profissionais: z.array(z.strictObject({ profissionalId: id, ...direitos })).max(1000),
});
export function apurarTransicaoPacote(entrada: unknown) {
  const d = z
    .strictObject({
      anterior: snapshotComposicaoPacoteSchema.nullable(),
      atual: snapshotComposicaoPacoteSchema,
    })
    .parse(entrada);
  const antes = d.anterior;
  if (
    antes &&
    (antes.clinicaId !== d.atual.clinicaId ||
      antes.cobrancaId !== d.atual.cobrancaId ||
      antes.pacoteId !== d.atual.pacoteId)
  )
    throw new Error("A posição anterior deve pertencer ao mesmo pacote e cobrança.");
  // Mantém o recebido histórico da última posição APURADA, não o da última revisão.
  const anterior = antes ? calcularComposicaoPacote(antes) : null;
  const atual = calcularComposicaoPacote(d.atual);
  return Object.freeze({
    clinicaId: d.atual.clinicaId,
    cobrancaId: d.atual.cobrancaId,
    pacoteId: d.atual.pacoteId,
    recebidoAnteriorCentavos: antes?.recebidoCentavos ?? 0,
    recebidoAtualCentavos: d.atual.recebidoCentavos,
    direitoAnteriorCentavos: anterior?.direitoAtualCentavos ?? 0,
    direitoAtualCentavos: atual.direitoAtualCentavos,
    movimentoCentavos: atual.direitoAtualCentavos - (anterior?.direitoAtualCentavos ?? 0),
    ...diferencasDireitosRateio(anterior, atual),
  });
}
export const consultarApuracaoPacoteSchema = z.strictObject({ cobrancaId: id });
export const registrarApuracaoPacoteSchema = consultarApuracaoPacoteSchema.extend({
  chavePedido: id,
  composicaoId: id,
  anteriorId: id.nullable(),
  assinaturaConferida: z.string().regex(/^[a-f0-9]{64}$/),
  confirmarApuracao: z.literal(true),
});
export const historicoApuracaoPacoteSchema = consultarApuracaoPacoteSchema.extend({
  depois: z.number().int().min(1).max(2147483647).optional(),
});
export class ConflitoApuracaoPacote extends Error {
  constructor(
    readonly codigo:
      "BASE_INCOMPATIVEL" | "CONFERENCIA" | "SEM_ALTERACAO" | "PEDIDO_DIVERGENTE" | "LIMITE_VERSAO",
    mensagem: string,
  ) {
    super(mensagem);
  }
}
