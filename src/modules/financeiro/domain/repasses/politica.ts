import { z } from "zod";
const id = z.uuid().transform((v) => v.toLowerCase());
const comuns = {
  metodoRateio: z.literal("maiores_medias_v1"),
  unidadesSemUso: z.literal("reservar_sem_repasse"),
  faltas: z.literal("conferencia_explicita"),
  cancelamentos: z.literal("conferencia_explicita"),
  atribuicaoProfissional: z.literal("por_unidade_identificada"),
  comissao: z.literal("alocacao_explicita"),
};
export const modalidadePoliticaRateioSchema = z.enum(["pacote", "mensalidade"]);
export const regrasPoliticaRateioSchema = z.discriminatedUnion("modalidade", [
  z.strictObject({
    modalidade: z.literal("pacote"),
    regras: z.strictObject({
      ...comuns,
      liberacaoCreditos: z.literal("quitacao_integral"),
      limiteUnidades: z.literal(500),
    }),
  }),
  z.strictObject({
    modalidade: z.literal("mensalidade"),
    regras: z.strictObject({ ...comuns, limiteUnidades: z.literal(1000) }),
  }),
]);
const aprovacao = {
  chavePedido: id,
  anteriorId: id.nullable(),
  confirmarAprovacao: z.literal(true),
  referenciaValidacao: z.string().trim().min(1).max(160),
};
export const aprovarPoliticaRateioSchema = z.discriminatedUnion("modalidade", [
  regrasPoliticaRateioSchema.options[0].extend(aprovacao),
  regrasPoliticaRateioSchema.options[1].extend(aprovacao),
]);
export const consultarPoliticaRateioSchema = z.strictObject({
  modalidade: modalidadePoliticaRateioSchema,
});
export const historicoPoliticaRateioSchema = consultarPoliticaRateioSchema.extend({
  depois: z.number().int().min(1).max(2147483647).optional(),
});
export class ConflitoPoliticaRateio extends Error {
  constructor(
    readonly codigo: "CONFERENCIA" | "PEDIDO_DIVERGENTE" | "SEM_ALTERACAO" | "LIMITE_VERSAO",
    mensagem: string,
  ) {
    super(mensagem);
  }
}
