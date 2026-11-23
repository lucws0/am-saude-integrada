ALTER TABLE "VinculoAssistencial"
 ADD COLUMN "registradoPorId" uuid,
 ADD COLUMN "registradoEm" timestamptz(6) NOT NULL DEFAULT clock_timestamp(),
 ADD COLUMN "encerradoPorId" uuid,
 ADD COLUMN "encerradoEm" timestamptz(6),
 ADD COLUMN "motivoEncerramento" varchar(200),
 ADD CONSTRAINT "Vinculo_encerramento" CHECK (
  ("encerradoEm" IS NULL AND "encerradoPorId" IS NULL AND "motivoEncerramento" IS NULL) OR
  (NOT ativo AND "encerradoEm" IS NOT NULL AND "encerradoPorId" IS NOT NULL AND length(btrim("motivoEncerramento")) >= 5)
 );
CREATE INDEX "VinculoAssistencial_pacienteId_id_idx" ON "VinculoAssistencial" ("pacienteId", id);
CREATE TABLE "Consentimento" (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 "pacienteId" uuid NOT NULL REFERENCES "Paciente"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
 finalidade varchar(32) NOT NULL CHECK (finalidade IN ('ciencia_aviso','assistencia','comunicacao_email','comunicacao_whatsapp')),
 estado varchar(12) NOT NULL CHECK (estado IN ('ciencia','aceite','recusa','revogacao')),
 "termoCodigo" varchar(60) NOT NULL, "termoVersao" varchar(40) NOT NULL,
 "termoTexto" varchar(3000) NOT NULL, "termoHash" char(64) NOT NULL CHECK ("termoHash" ~ '^[0-9a-f]{64}$'),
 "baseLegalReferencia" varchar(200) NOT NULL,
 signatario varchar(16) NOT NULL CHECK (signatario IN ('paciente','responsavel')),
 "signatarioNome" varchar(150) NOT NULL,
 "responsavelId" uuid REFERENCES "ResponsavelPaciente"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
 "evidenciaReferencia" varchar(200) NOT NULL, "ocorridoEm" timestamptz(6) NOT NULL,
 "registradoPorId" uuid NOT NULL, "registradoEm" timestamptz(6) NOT NULL DEFAULT clock_timestamp(),
 "anteriorId" uuid UNIQUE REFERENCES "Consentimento"(id) ON DELETE RESTRICT,
 CHECK ((signatario = 'responsavel') = ("responsavelId" IS NOT NULL)),
 CHECK ((finalidade = 'ciencia_aviso' AND estado IN ('ciencia','recusa')) OR (finalidade <> 'ciencia_aviso' AND estado <> 'ciencia')),
 CHECK (estado <> 'revogacao' OR "anteriorId" IS NOT NULL)
);
CREATE INDEX "Consentimento_pacienteId_finalidade_registradoEm_idx" ON "Consentimento" ("pacienteId", finalidade, "registradoEm");
CREATE INDEX "Consentimento_pacienteId_id_idx" ON "Consentimento" ("pacienteId", id);
CREATE TRIGGER consentimento_sem_edicao BEFORE UPDATE ON "Consentimento" FOR EACH STATEMENT EXECUTE FUNCTION impedir_mutacao_trilha();
-- A remoção física é reservada à operação de retenção/exclusão homologada; não há DELETE na aplicação.
REVOKE UPDATE, DELETE, TRUNCATE ON "Consentimento" FROM PUBLIC;
ALTER TABLE "EventoCadastroPaciente" DROP CONSTRAINT "EventoCadastroPaciente_acao_check";
ALTER TABLE "EventoCadastroPaciente" ADD CONSTRAINT "EventoCadastroPaciente_acao_check" CHECK(acao IN ('salvar_contato','salvar_responsavel','salvar_plano','inativar_contato','inativar_responsavel','inativar_plano','autorizar_excecao','revogar_excecao','criar_vinculo','encerrar_vinculo','registrar_consentimento'));
