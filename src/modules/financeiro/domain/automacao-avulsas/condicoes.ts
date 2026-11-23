import { z } from "zod";
import { conferenciaEmissaoAvulsaSchema } from "../concluir-sessao/emissao-avulsa";

const uuid = z.uuid().transform((v) => v.toLowerCase());
/** Primeiro incremento: escopo fechado em um evento, nunca uma regra curinga. */
export const condicoesSchema = conferenciaEmissaoAvulsaSchema.extend({
  pacienteId: uuid,
  servicoId: uuid,
  profissionalId: uuid,
  versaoSessao: z.number().int().min(2).max(2147483646),
  regraPrecoId: uuid,
  valorCentavos: z.number().int().positive().max(2147483647),
  confirmarPagadorVerificado: z.literal(true),
  escopo: z.literal("evento_unico"),
});
export type CondicoesAvulsas = z.infer<typeof condicoesSchema>;
export const salvarCondicoesSchema = z.strictObject({
  chavePedido: uuid,
  versaoEsperada: z.number().int().nonnegative().max(2147483646),
  condicoes: condicoesSchema,
});
export const ativarCondicoesSchema = z.strictObject({
  chavePedido: uuid,
  configuracaoId: uuid,
  fonteConferida: z.string().regex(/^[a-f0-9]{64}$/),
  confirmarCondicoes: z.literal(true),
  confirmarSomenteAtivacaoTecnica: z.literal(true),
});
export class ConflitoAutomacaoAvulsa extends Error {}

export function conferirCondicoes(
  d: CondicoesAvulsas,
  atual: {
    sessao: { pacienteId: string; servicoId: string; profissionalId: string; versao: number };
    preco: { regraPrecoId: string; valorCentavos: number };
  },
) {
  if (
    d.pacienteId !== atual.sessao.pacienteId ||
    d.servicoId !== atual.sessao.servicoId ||
    d.profissionalId !== atual.sessao.profissionalId ||
    d.versaoSessao !== atual.sessao.versao ||
    d.regraPrecoId !== atual.preco.regraPrecoId ||
    d.valorCentavos !== atual.preco.valorCentavos
  )
    throw new ConflitoAutomacaoAvulsa(
      "Condições divergem da sessão ou do preço atual. Confira novamente.",
    );
}

/** Nenhuma ativação desta entrega concede capacidade de emitir. */
export function adapterConsumidorAvulsas(optIn: boolean) {
  return {
    optIn,
    execucaoAutorizada: false as const,
    codigo: optIn ? "INTEGRACAO_ATOMICA_PENDENTE" : "OPT_IN_AUSENTE",
    resolucao: "reconhecer" as const,
  };
}
