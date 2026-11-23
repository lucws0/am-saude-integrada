import { z } from "zod";
import { centavosSchema, LIMITE_CENTAVOS } from "../precos";
const id = z.uuid().transform((v) => v.toLowerCase());
const assinatura = z.string().regex(/^[a-f0-9]{64}$/);
export const posicaoLiquidacaoRepasseSchema = z
  .strictObject({
    origem: z.enum(["pacote", "mensalidade"]).optional(),
    limiteHistoricoComissaoCentavos: centavosSchema.optional(),
    clinicaId: id,
    profissionalId: id,
    cobrancaId: id,
    apuracaoId: id,
    versaoApuracao: z.number().int().min(1).max(2147483647),
    assinaturaApuracao: assinatura,
    assinaturaAtual: assinatura.nullable(),
    comissaoTotalCentavos: centavosSchema,
    direitoCentavos: centavosSchema,
    alocadoLiquidacoesCentavos: centavosSchema,
  })
  .superRefine((p, ctx) => {
    if (
      p.limiteHistoricoComissaoCentavos !== undefined &&
      (p.origem !== "mensalidade" || p.limiteHistoricoComissaoCentavos < p.comissaoTotalCentavos)
    )
      ctx.addIssue({
        code: "custom",
        message: "Limite histórico só é permitido para comissão mensal conferida.",
      });
    if (
      p.direitoCentavos > p.comissaoTotalCentavos ||
      p.alocadoLiquidacoesCentavos > (p.limiteHistoricoComissaoCentavos ?? p.comissaoTotalCentavos)
    )
      ctx.addIssue({
        code: "custom",
        message: "A posição excede a comissão atual ou seu limite histórico conferido.",
      });
  });
export const planoLiquidacaoRepasseSchema = z.strictObject({
  clinicaId: id,
  profissionalId: id,
  posicoes: z.array(posicaoLiquidacaoRepasseSchema).max(1000),
});
export class ConflitoSaldoRepasse extends Error {
  constructor(
    readonly codigo: "CONTEXTO" | "DUPLICIDADE" | "BASE_INCOMPATIVEL" | "APURACAO_DESATUALIZADA",
    mensagem: string,
  ) {
    super(mensagem);
  }
}
export type EstadoPlanoLiquidacaoRepasse =
  | "sem_saldo"
  | "a_pagar"
  | "compensacao_necessaria"
  | "compensacao_sem_pagamento"
  | "credito_a_compensar"
  | "limite_excedido";
function numeroExato(valor: bigint) {
  const n = Number(valor);
  if (!Number.isSafeInteger(n)) throw new Error("Saldo de repasse fora do intervalo suportado.");
  return n;
}
/**
 * Apenas planejamento matemático. A composição completa, fontes e alocações devem ser lidas
 * pelo servidor sob lock. Este resultado não autoriza compensação ou transferência.
 */
export function planejarLiquidacaoRepasse(entrada: unknown) {
  const p = planoLiquidacaoRepasseSchema.parse(entrada),
    cobrancas = new Set<string>(),
    apuracoes = new Set<string>();
  let creditos = 0n,
    ajustes = 0n;
  const itens = [];
  for (const r of p.posicoes) {
    if (r.clinicaId !== p.clinicaId || r.profissionalId !== p.profissionalId)
      throw new ConflitoSaldoRepasse(
        "CONTEXTO",
        "As posições devem pertencer à mesma clínica e ao mesmo profissional.",
      );
    if (cobrancas.has(r.cobrancaId) || apuracoes.has(r.apuracaoId))
      throw new ConflitoSaldoRepasse(
        "DUPLICIDADE",
        "Há posições repetidas na conferência de liquidação.",
      );
    cobrancas.add(r.cobrancaId);
    apuracoes.add(r.apuracaoId);
    if (r.assinaturaAtual === null)
      throw new ConflitoSaldoRepasse(
        "BASE_INCOMPATIVEL",
        "Há uma base que exige conferência específica antes de liquidar.",
      );
    if (r.assinaturaAtual !== r.assinaturaApuracao)
      throw new ConflitoSaldoRepasse(
        "APURACAO_DESATUALIZADA",
        "Atualize as apurações antes de conferir a liquidação.",
      );
    const saldo = BigInt(r.direitoCentavos) - BigInt(r.alocadoLiquidacoesCentavos);
    if (saldo > 0n) creditos += saldo;
    else ajustes -= saldo;
    if (saldo !== 0n)
      itens.push(
        Object.freeze({
          ...(r.origem ? { origem: r.origem } : {}),
          cobrancaId: r.cobrancaId,
          apuracaoId: r.apuracaoId,
          versaoApuracao: r.versaoApuracao,
          direitoCentavos: r.direitoCentavos,
          alocadoLiquidacoesCentavos: r.alocadoLiquidacoesCentavos,
          saldoCentavos: numeroExato(saldo),
        }),
      );
  }
  const liquido = creditos - ajustes;
  let estado: EstadoPlanoLiquidacaoRepasse;
  if (liquido > BigInt(LIMITE_CENTAVOS)) estado = "limite_excedido";
  else if (liquido < 0n) estado = "credito_a_compensar";
  else if (ajustes > 0n)
    estado = liquido === 0n ? "compensacao_sem_pagamento" : "compensacao_necessaria";
  else estado = liquido === 0n ? "sem_saldo" : "a_pagar";
  return Object.freeze({
    clinicaId: p.clinicaId,
    profissionalId: p.profissionalId,
    moeda: "BRL" as const,
    itens: Object.freeze(
      itens.sort((a, b) =>
        a.cobrancaId < b.cobrancaId ? -1 : a.cobrancaId > b.cobrancaId ? 1 : 0,
      ),
    ),
    creditosCentavos: numeroExato(creditos),
    ajustesNegativosCentavos: numeroExato(ajustes),
    saldoLiquidoCentavos: numeroExato(liquido),
    pagamentoPrevistoCentavos:
      liquido > BigInt(LIMITE_CENTAVOS) ? null : liquido > 0n ? numeroExato(liquido) : 0,
    exigeConfirmacaoCompensacao: ajustes > 0n,
    estado,
  });
}
