CREATE TABLE "ContatoPaciente" (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), "pacienteId" uuid NOT NULL REFERENCES "Paciente"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
 nome varchar(150) NOT NULL CHECK(length(btrim(nome)) >= 2), parentesco varchar(60) NOT NULL,
 telefone varchar(16), email varchar(254), emergencia boolean NOT NULL DEFAULT false, ativo boolean NOT NULL DEFAULT true,
 "criadoEm" timestamptz(6) NOT NULL DEFAULT CURRENT_TIMESTAMP, "atualizadoEm" timestamptz(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 CHECK(telefone IS NOT NULL OR email IS NOT NULL), CHECK(NOT emergencia OR telefone IS NOT NULL)
);
CREATE INDEX "ContatoPaciente_pacienteId_ativo_idx" ON "ContatoPaciente" ("pacienteId", ativo);
CREATE TABLE "ResponsavelPaciente" (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), "pacienteId" uuid NOT NULL REFERENCES "Paciente"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
 nome varchar(150) NOT NULL CHECK(length(btrim(nome)) >= 2), parentesco varchar(60) NOT NULL,
 telefone varchar(16), email varchar(254), tipo varchar(16) NOT NULL CHECK(tipo IN ('mae','pai','tutor','curador','outro')),
 "verificacaoReferencia" varchar(200) NOT NULL CHECK(length(btrim("verificacaoReferencia")) >= 2), "verificadoEm" date NOT NULL, "validadeAte" date,
 restricoes varchar(1000), ativo boolean NOT NULL DEFAULT true, "registradoPorId" uuid NOT NULL,
 "criadoEm" timestamptz(6) NOT NULL DEFAULT CURRENT_TIMESTAMP, CHECK(telefone IS NOT NULL OR email IS NOT NULL), CHECK("validadeAte" IS NULL OR "validadeAte" >= "verificadoEm")
);
CREATE INDEX "ResponsavelPaciente_pacienteId_ativo_idx" ON "ResponsavelPaciente" ("pacienteId", ativo);
CREATE TABLE "PlanoPaciente" (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), "pacienteId" uuid NOT NULL REFERENCES "Paciente"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
 operadora varchar(100) NOT NULL, plano varchar(100) NOT NULL, matricula varchar(80) NOT NULL,
 "validadeAte" date, ativo boolean NOT NULL DEFAULT true, "criadoEm" timestamptz(6) NOT NULL DEFAULT CURRENT_TIMESTAMP, "atualizadoEm" timestamptz(6) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "PlanoPaciente_pacienteId_ativo_idx" ON "PlanoPaciente" ("pacienteId", ativo);
CREATE TABLE "ExcecaoRepresentacao" (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), "pacienteId" uuid NOT NULL REFERENCES "Paciente"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
 justificativa varchar(1000) NOT NULL CHECK(length(btrim(justificativa)) >= 20), "reavaliarEm" date NOT NULL,
 "autorizadaPorId" uuid NOT NULL, "autorizadaEm" timestamptz(6) NOT NULL DEFAULT clock_timestamp(), "revogadaEm" timestamptz(6)
);
CREATE INDEX "ExcecaoRepresentacao_pacienteId_reavaliarEm_idx" ON "ExcecaoRepresentacao" ("pacienteId", "reavaliarEm");
CREATE TABLE "EventoCadastroPaciente" (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), "pacienteId" uuid NOT NULL, "atorId" uuid NOT NULL,
 acao varchar(32) NOT NULL CHECK(acao IN ('salvar_contato','salvar_responsavel','salvar_plano','inativar_contato','inativar_responsavel','inativar_plano','autorizar_excecao','revogar_excecao')),
 "entidadeId" uuid NOT NULL, "ocorridoEm" timestamptz(6) NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX "EventoCadastroPaciente_pacienteId_ocorridoEm_idx" ON "EventoCadastroPaciente" ("pacienteId", "ocorridoEm");
CREATE TRIGGER cadastro_evento_imutavel BEFORE UPDATE OR DELETE ON "EventoCadastroPaciente" FOR EACH STATEMENT EXECUTE FUNCTION impedir_mutacao_trilha();
CREATE TRIGGER cadastro_evento_sem_truncate BEFORE TRUNCATE ON "EventoCadastroPaciente" FOR EACH STATEMENT EXECUTE FUNCTION impedir_mutacao_trilha();
CREATE FUNCTION preservar_representacao() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF (to_jsonb(NEW) - CASE WHEN TG_TABLE_NAME = 'ResponsavelPaciente' THEN 'ativo' ELSE 'revogadaEm' END) IS DISTINCT FROM (to_jsonb(OLD) - CASE WHEN TG_TABLE_NAME = 'ResponsavelPaciente' THEN 'ativo' ELSE 'revogadaEm' END) THEN
 RAISE EXCEPTION 'Representação exige novo registro' USING ERRCODE = '42501'; END IF;
 IF TG_TABLE_NAME = 'ResponsavelPaciente' THEN
  IF NOT OLD.ativo AND NEW.ativo THEN RAISE EXCEPTION 'Representação inativa' USING ERRCODE = '42501'; END IF;
 ELSE
  IF OLD."revogadaEm" IS NOT NULL THEN RAISE EXCEPTION 'Exceção revogada' USING ERRCODE = '42501'; END IF;
 END IF;
 RETURN NEW;
END;
$$;
CREATE TRIGGER responsavel_versao BEFORE UPDATE ON "ResponsavelPaciente" FOR EACH ROW EXECUTE FUNCTION preservar_representacao();
CREATE TRIGGER excecao_versao BEFORE UPDATE ON "ExcecaoRepresentacao" FOR EACH ROW EXECUTE FUNCTION preservar_representacao();
REVOKE ALL ON "EventoCadastroPaciente" FROM PUBLIC;
CREATE UNIQUE INDEX "ExcecaoRepresentacao_vigente_key" ON "ExcecaoRepresentacao" ("pacienteId") WHERE "revogadaEm" IS NULL;
