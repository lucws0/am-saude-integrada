/** Classificação para conferência humana; nenhuma classificação autoriza uma mutação. */
export function classificarRecebimentosAvulsa(
  pagamentos: readonly { quantidadeCobrancas: number; estornado: boolean }[],
) {
  if (!pagamentos.length) return "sem_recebimento" as const;
  if (pagamentos.some((p) => p.quantidadeCobrancas > 1))
    return "pagamento_compartilhado_bloqueado" as const;
  if (pagamentos.every((p) => p.estornado)) return "historico_totalmente_estornado" as const;
  return "recebimento_ativo_exige_conciliacao" as const;
}
