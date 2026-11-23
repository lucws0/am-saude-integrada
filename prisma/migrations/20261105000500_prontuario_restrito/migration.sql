CREATE TABLE "Prontuario" (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 "clinicaId" uuid NOT NULL REFERENCES "Clinica"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
 "pacienteId" uuid NOT NULL REFERENCES "Paciente"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
 especialidade "Especialidade" NOT NULL,
 "autorUsuarioId" uuid NOT NULL REFERENCES "Usuario"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
 "autorProfissionalId" uuid NOT NULL REFERENCES "Profissional"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
 "criadoEm" timestamptz(3) NOT NULL DEFAULT clock_timestamp(),
 UNIQUE("clinicaId", "pacienteId", especialidade, "autorProfissionalId")
);
CREATE INDEX "Prontuario_clinicaId_pacienteId_especialidade_criadoEm_id_idx" ON "Prontuario"("clinicaId", "pacienteId", especialidade, "criadoEm", id);
CREATE TABLE "EventoProntuario" (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 "prontuarioId" uuid NOT NULL REFERENCES "Prontuario"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
 tipo varchar(24) NOT NULL CHECK(tipo IN ('abertura','avaliacao','evolucao','plano','exercicios','registro_psicologico','adendo')),
 "registroId" uuid NOT NULL,
 "criadoEm" timestamptz(3) NOT NULL DEFAULT clock_timestamp(),
 UNIQUE("prontuarioId", tipo, "registroId")
);
CREATE INDEX "EventoProntuario_prontuarioId_criadoEm_id_idx" ON "EventoProntuario"("prontuarioId", "criadoEm", id);
CREATE FUNCTION validar_prontuario() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP = 'UPDATE' THEN RAISE EXCEPTION 'Identidade do prontuario imutavel'; END IF;
 IF NOT EXISTS (SELECT 1 FROM "Paciente" p JOIN "Profissional" f ON f.id=NEW."autorProfissionalId" JOIN "Usuario" u ON u.id=NEW."autorUsuarioId" WHERE p.id=NEW."pacienteId" AND p."clinicaId"=NEW."clinicaId" AND f."clinicaId"=NEW."clinicaId" AND u."clinicaId"=NEW."clinicaId" AND f."usuarioId"=u.id) THEN RAISE EXCEPTION 'Contexto do prontuario invalido'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER "Prontuario_contexto" BEFORE INSERT OR UPDATE ON "Prontuario" FOR EACH ROW EXECUTE FUNCTION validar_prontuario();
CREATE FUNCTION validar_evento_prontuario() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE e "Especialidade";
BEGIN
 IF TG_OP = 'UPDATE' OR TG_OP = 'DELETE' THEN RAISE EXCEPTION 'Evento clinico imutavel'; END IF;
 SELECT especialidade INTO e FROM "Prontuario" WHERE id=NEW."prontuarioId";
 IF (NEW.tipo IN ('avaliacao','evolucao','plano','exercicios') AND e <> 'fisioterapia') OR (NEW.tipo='registro_psicologico' AND e <> 'psicologia') OR (NEW.tipo='abertura' AND NEW."registroId" <> NEW."prontuarioId") THEN RAISE EXCEPTION 'Tipo de evento incompativel'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER "EventoProntuario_contexto" BEFORE INSERT OR UPDATE OR DELETE ON "EventoProntuario" FOR EACH ROW EXECUTE FUNCTION validar_evento_prontuario();
