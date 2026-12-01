-- T-4.6: trilha durável de tentativas clínicas negadas, fora da transação abortada.
-- Sem texto livre, sem payload e sem indicação de existência de NotaPrivada.

ALTER TABLE "EventoAuditoria" ALTER COLUMN "registroId" DROP NOT NULL;

ALTER TABLE "EventoAuditoria"
  ADD COLUMN "acaoTentada" varchar(16);

ALTER TABLE "EventoAuditoria"
  DROP CONSTRAINT IF EXISTS "EventoAuditoria_acao_check";
ALTER TABLE "EventoAuditoria"
  ADD CONSTRAINT "EventoAuditoria_acao_check"
  CHECK (acao IN ('ler', 'listar', 'criar', 'alterar', 'exportar', 'negar'));

ALTER TABLE "EventoAuditoria"
  ADD CONSTRAINT "EventoAuditoria_acaoTentada_check"
  CHECK ("acaoTentada" IS NULL OR "acaoTentada" IN ('ler', 'listar', 'criar', 'alterar', 'exportar'));

ALTER TABLE "EventoAuditoria"
  ADD CONSTRAINT "EventoAuditoria_negacao_check"
  CHECK (
    (acao = 'negar' AND "acaoTentada" IS NOT NULL)
    OR (acao <> 'negar' AND "acaoTentada" IS NULL)
  );

CREATE INDEX "EventoAuditoria_negacao_idx"
  ON "EventoAuditoria" ("clinicaId", acao, "ocorridoEm")
  WHERE acao = 'negar';
