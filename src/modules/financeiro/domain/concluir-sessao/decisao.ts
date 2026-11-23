import { z } from "zod";
const id = z.uuid().transform((v) => v.toLowerCase());
const versao = z.number().int().min(1).max(2147483647);
const entradaSchema = z.strictObject({
  evento: z.strictObject({
    id,
    clinicaId: id,
    sessaoId: id,
    tipo: z.enum(["sessao_concluida", "conclusao_corrigida"]),
    versaoSessao: versao,
    chaveNegocio: z.string().max(120),
  }),
  sessao: z.strictObject({
    id,
    clinicaId: id,
    versao,
    status: z.enum(["agendado", "confirmado", "compareceu", "faltou", "cancelado", "remarcado"]),
  }),
  coberturas: z.array(
    z.strictObject({ pacoteId: id, movimentoId: id, tipo: z.enum(["reserva", "consumo"]) }),
  ),
});
export class ConflitoFaturamentoSessao extends Error {}
/** Decisão interna sobre projeções atuais do banco. Não emite cobrança nem autoriza consumo. */
export function avaliarConclusaoFinanceira(entrada: unknown) {
  const { evento: e, sessao: s, coberturas } = entradaSchema.parse(entrada);
  const chaveEsperada =
    e.tipo === "sessao_concluida" ? `conclusao:${s.id}` : `correcao:${s.id}:${e.versaoSessao}`;
  if (
    e.clinicaId !== s.clinicaId ||
    e.sessaoId !== s.id ||
    e.chaveNegocio !== chaveEsperada ||
    e.versaoSessao > s.versao
  )
    throw new ConflitoFaturamentoSessao("Evento não corresponde à sessão e à versão registradas.");
  const referencia = { eventoId: e.id, sessaoId: s.id, chaveNegocio: e.chaveNegocio };
  // Correção sempre exige compensação explícita, mesmo quando a sessão voltou a compareceu.
  if (e.tipo === "conclusao_corrigida")
    return { ...referencia, tipo: "compensacao_necessaria" as const };
  if (e.versaoSessao !== s.versao || s.status !== "compareceu")
    return { ...referencia, tipo: "evento_superado" as const };
  if (coberturas.length > 1 || coberturas.some((c) => c.tipo !== "consumo"))
    throw new ConflitoFaturamentoSessao(
      "Conclusão com cobertura inconsistente. Requer conferência financeira.",
    );
  if (coberturas.length === 1)
    return {
      ...referencia,
      tipo: "coberto_por_pacote" as const,
      pacoteId: coberturas[0].pacoteId,
      consumoId: coberturas[0].movimentoId,
    };
  // Ausência de pacote não comprova modalidade avulsa: mensalidade ainda deve ser resolvida.
  return { ...referencia, tipo: "verificar_outras_coberturas" as const };
}
