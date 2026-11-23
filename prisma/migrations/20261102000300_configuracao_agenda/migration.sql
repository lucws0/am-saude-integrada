CREATE TABLE "Servico" (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), "clinicaId" uuid NOT NULL REFERENCES "Clinica"(id) ON DELETE RESTRICT,
 nome varchar(100) NOT NULL CHECK(length(btrim(nome)) >= 2), especialidade varchar(20) NOT NULL CHECK(especialidade IN ('psicologia','fisioterapia')),
 modalidade varchar(12) NOT NULL CHECK(modalidade IN ('presencial','online','ambas')), "duracaoMin" integer NOT NULL CHECK("duracaoMin" BETWEEN 5 AND 240),
 ativo boolean NOT NULL DEFAULT true, versao integer NOT NULL DEFAULT 1 CHECK(versao > 0),
 "criadoEm" timestamptz(6) NOT NULL DEFAULT clock_timestamp(), "atualizadoEm" timestamptz(6) NOT NULL DEFAULT clock_timestamp(), UNIQUE("clinicaId",nome)
);
CREATE TABLE "DisponibilidadeProfissional" (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), "clinicaId" uuid NOT NULL REFERENCES "Clinica"(id) ON DELETE RESTRICT,
 "profissionalId" uuid NOT NULL UNIQUE REFERENCES "Profissional"(id) ON DELETE RESTRICT,
 semana jsonb NOT NULL CHECK(jsonb_typeof(semana)='array' AND jsonb_array_length(semana)<=28),
 versao integer NOT NULL DEFAULT 1 CHECK(versao>0), "atualizadoEm" timestamptz(6) NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE "ExcecaoDisponibilidade" (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), "clinicaId" uuid NOT NULL REFERENCES "Clinica"(id) ON DELETE RESTRICT,
 "profissionalId" uuid NOT NULL REFERENCES "Profissional"(id) ON DELETE RESTRICT,
 data date NOT NULL, janelas jsonb NOT NULL CHECK(jsonb_typeof(janelas)='array' AND jsonb_array_length(janelas)<=8),
 versao integer NOT NULL DEFAULT 1 CHECK(versao>0), "atualizadoEm" timestamptz(6) NOT NULL DEFAULT clock_timestamp(), UNIQUE("profissionalId",data)
);
CREATE FUNCTION validar_profissional_configuracao() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM "Profissional" WHERE id=NEW."profissionalId" AND "clinicaId"=NEW."clinicaId") THEN
 RAISE EXCEPTION 'Profissional fora da clínica' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END;
$$;
CREATE TRIGGER disponibilidade_clinica BEFORE INSERT OR UPDATE ON "DisponibilidadeProfissional" FOR EACH ROW EXECUTE FUNCTION validar_profissional_configuracao();
CREATE TRIGGER excecao_disponibilidade_clinica BEFORE INSERT OR UPDATE ON "ExcecaoDisponibilidade" FOR EACH ROW EXECUTE FUNCTION validar_profissional_configuracao();
CREATE TABLE "EventoConfiguracaoAgenda" (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), "clinicaId" uuid NOT NULL, "atorId" uuid NOT NULL,
 acao varchar(24) NOT NULL CHECK(acao IN ('salvar_servico','salvar_sala','salvar_semana','salvar_excecao')), "entidadeId" uuid NOT NULL,
 "ocorridoEm" timestamptz(6) NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX "EventoConfiguracaoAgenda_clinicaId_ocorridoEm_idx" ON "EventoConfiguracaoAgenda" ("clinicaId","ocorridoEm");
CREATE TRIGGER configuracao_agenda_imutavel BEFORE UPDATE OR DELETE ON "EventoConfiguracaoAgenda" FOR EACH STATEMENT EXECUTE FUNCTION impedir_mutacao_trilha();
CREATE TRIGGER configuracao_agenda_sem_truncate BEFORE TRUNCATE ON "EventoConfiguracaoAgenda" FOR EACH STATEMENT EXECUTE FUNCTION impedir_mutacao_trilha();
REVOKE ALL ON "EventoConfiguracaoAgenda" FROM PUBLIC;
