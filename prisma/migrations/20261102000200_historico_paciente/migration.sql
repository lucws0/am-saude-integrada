-- Projeção administrativa append-only; referências lógicas preservam a trilha após o ciclo das entidades.
CREATE TABLE "EventoHistoricoPaciente" (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), "clinicaId" uuid NOT NULL, "pacienteId" uuid NOT NULL,
 origem varchar(16) NOT NULL CHECK (origem IN ('agenda','financeiro')),
 codigo varchar(32) NOT NULL,
 "referenciaId" uuid NOT NULL, "eventoOrigemId" uuid NOT NULL, "profissionalId" uuid,
 "ocorridoEm" timestamptz(6) NOT NULL, "registradoEm" timestamptz(6) NOT NULL DEFAULT clock_timestamp(),
 CHECK ((origem = 'agenda' AND "profissionalId" IS NOT NULL AND codigo IN ('sessao_agendada','sessao_confirmada','sessao_compareceu','sessao_faltou','sessao_cancelada','sessao_remarcada','sessao_concluida')) OR
        (origem = 'financeiro' AND "profissionalId" IS NULL AND codigo IN ('cobranca_criada','pagamento_registrado','estorno_registrado')))
);
CREATE UNIQUE INDEX "EventoHistoricoPaciente_origem_eventoOrigemId_key" ON "EventoHistoricoPaciente" (origem, "eventoOrigemId");
CREATE INDEX "EventoHistoricoPaciente_clinicaId_pacienteId_ocorridoEm_id_idx" ON "EventoHistoricoPaciente" ("clinicaId", "pacienteId", "ocorridoEm", id);
CREATE INDEX "AnexoPrivado_clinicaId_criadoEm_id_idx" ON "AnexoPrivado" ("clinicaId", "criadoEm", id);
CREATE TRIGGER historico_evento_imutavel BEFORE UPDATE OR DELETE ON "EventoHistoricoPaciente" FOR EACH STATEMENT EXECUTE FUNCTION impedir_mutacao_trilha();
CREATE TRIGGER historico_evento_sem_truncate BEFORE TRUNCATE ON "EventoHistoricoPaciente" FOR EACH STATEMENT EXECUTE FUNCTION impedir_mutacao_trilha();
REVOKE ALL ON "EventoHistoricoPaciente" FROM PUBLIC;
