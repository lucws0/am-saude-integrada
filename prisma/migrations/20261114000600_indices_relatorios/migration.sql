BEGIN;
-- Consultas financeiras dos relatórios usam intervalos de timestamp no fuso da clínica.
-- Índices por clínica e instante do movimento evitam varrer a tabela inteira em períodos curtos.
CREATE INDEX "Cobranca_relatorio_idx" ON "Cobranca"("clinicaId","criadoEm");
CREATE INDEX "Pagamento_recebido_idx" ON "Pagamento"("clinicaId","recebidoEm");
CREATE INDEX "CancelamentoCobranca_relatorio_idx" ON "CancelamentoCobranca"("clinicaId","criadoEm");
CREATE INDEX "EncerramentoPacoteRegraA_relatorio_idx" ON "EncerramentoPacoteRegraA"("clinicaId","criadoEm");
CREATE INDEX "EstornoPagamento_relatorio_idx" ON "EstornoPagamento"("clinicaId","criadoEm");
CREATE INDEX "ReversaoAlocacaoPagamento_relatorio_idx" ON "ReversaoAlocacaoPagamento"("clinicaId","criadoEm");
COMMIT;
