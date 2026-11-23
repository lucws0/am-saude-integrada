import { z } from "zod";
import { centavosSchema } from "../precos";
import { snapshotComposicaoMensalSchema } from "./composicao-mensal";
import { calcularComposicaoMensal } from "./condicoes-mensais";
import { diferencasDireitosRateio } from "./diferencas";
const id = z.uuid().transform((v) => v.toLowerCase());
const diferenca = z.number().int().min(-999999999).max(999999999);
const direitos = {
  direitoAnteriorCentavos: centavosSchema,
  direitoAtualCentavos: centavosSchema,
  movimentoCentavos: diferenca,
};
export const transicaoApuracaoMensalSchema = z.strictObject({
  clinicaId: id,
  cobrancaId: id,
  competenciaId: id,
  recebidoAnteriorCentavos: centavosSchema,
  recebidoAtualCentavos: centavosSchema,
  ...direitos,
  unidades: z.array(z.strictObject({ unidadeId: id, profissionalId: id, ...direitos })).max(1000),
  profissionais: z.array(z.strictObject({ profissionalId: id, ...direitos })).max(1000),
});
export function apurarTransicaoMensal(entrada: unknown) {
  const d = z
    .strictObject({
      anterior: snapshotComposicaoMensalSchema.nullable(),
      atual: snapshotComposicaoMensalSchema,
    })
    .parse(entrada);
  const antes = d.anterior;
  if (
    antes &&
    Object.keys(antes.condicoes.origem).some(
      (campo) =>
        antes.condicoes.origem[campo as keyof typeof antes.condicoes.origem] !==
        d.atual.condicoes.origem[campo as keyof typeof antes.condicoes.origem],
    )
  )
    throw new Error("A posição anterior deve pertencer ao mesma competência mensal e cobrança.");
  // Mantém o recebido histórico da última posição APURADA, não o da última revisão.
  const anterior = antes ? calcularComposicaoMensal(antes) : null;
  const atual = calcularComposicaoMensal(d.atual);
  return Object.freeze({
    clinicaId: d.atual.condicoes.origem.clinicaId,
    cobrancaId: d.atual.condicoes.origem.cobrancaId,
    competenciaId: d.atual.condicoes.origem.competenciaId,
    recebidoAnteriorCentavos: antes?.recebidoCentavos ?? 0,
    recebidoAtualCentavos: d.atual.recebidoCentavos,
    direitoAnteriorCentavos: anterior?.direitoAtualCentavos ?? 0,
    direitoAtualCentavos: atual.direitoAtualCentavos,
    movimentoCentavos: atual.direitoAtualCentavos - (anterior?.direitoAtualCentavos ?? 0),
    ...diferencasDireitosRateio(anterior, atual),
  });
}
export const consultarApuracaoMensalSchema = z.strictObject({ cobrancaId: id });
export const registrarApuracaoMensalSchema = consultarApuracaoMensalSchema.extend({
  chavePedido: id,
  composicaoId: id,
  anteriorId: id.nullable(),
  assinaturaConferida: z.string().regex(/^[a-f0-9]{64}$/),
  confirmarApuracao: z.literal(true),
});
export const historicoApuracaoMensalSchema = consultarApuracaoMensalSchema.extend({
  depois: z.number().int().min(1).max(2147483647).optional(),
});
export class ConflitoApuracaoMensal extends Error {
  constructor(
    readonly codigo:
      "BASE_INCOMPATIVEL" | "CONFERENCIA" | "SEM_ALTERACAO" | "PEDIDO_DIVERGENTE" | "LIMITE_VERSAO",
    mensagem: string,
  ) {
    super(mensagem);
  }
}
