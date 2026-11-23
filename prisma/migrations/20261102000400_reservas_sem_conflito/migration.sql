-- A extensão btree_gist foi instalada na migration de infraestrutura, sem fallback em memória.
CREATE TABLE "OcupacaoAgenda" (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 "clinicaId" uuid NOT NULL REFERENCES "Clinica"(id) ON DELETE RESTRICT,
 tipo varchar(12) NOT NULL CHECK(tipo IN ('sessao','bloqueio')),
 "referenciaId" uuid NOT NULL,
 "profissionalId" uuid REFERENCES "Profissional"(id) ON DELETE RESTRICT,
 "salaId" uuid REFERENCES "Sala"(id) ON DELETE RESTRICT,
 "pacienteId" uuid REFERENCES "Paciente"(id) ON DELETE RESTRICT,
 inicio timestamptz(6) NOT NULL, fim timestamptz(6) NOT NULL,
 ativa boolean NOT NULL DEFAULT true, versao integer NOT NULL DEFAULT 1 CHECK(versao>0),
 "registradoPorId" uuid NOT NULL, "criadoEm" timestamptz(6) NOT NULL DEFAULT clock_timestamp(),
 "liberadaEm" timestamptz(6), "liberadaPorId" uuid, "motivoLiberacao" varchar(200),
 CONSTRAINT "OcupacaoAgenda_intervalo" CHECK(isfinite(inicio) AND isfinite(fim) AND fim>inicio),
 CONSTRAINT "OcupacaoAgenda_recursos" CHECK(
  (tipo='sessao' AND "profissionalId" IS NOT NULL AND "pacienteId" IS NOT NULL) OR
  (tipo='bloqueio' AND "pacienteId" IS NULL AND ("profissionalId" IS NOT NULL OR "salaId" IS NOT NULL))
 ),
 CONSTRAINT "OcupacaoAgenda_liberacao" CHECK(
  (ativa AND "liberadaEm" IS NULL AND "liberadaPorId" IS NULL AND "motivoLiberacao" IS NULL) OR
  (NOT ativa AND "liberadaEm" IS NOT NULL AND "liberadaPorId" IS NOT NULL AND length(btrim("motivoLiberacao")) BETWEEN 10 AND 200)
 ),
 UNIQUE("clinicaId",tipo,"referenciaId"),
 UNIQUE(id,"clinicaId",inicio,fim,ativa)
);
CREATE TABLE "ReservaAgenda" (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 "ocupacaoId" uuid NOT NULL, "clinicaId" uuid NOT NULL,
 "recursoTipo" varchar(16) NOT NULL CHECK("recursoTipo" IN ('profissional','sala','paciente')),
 "recursoId" uuid NOT NULL, inicio timestamptz(6) NOT NULL, fim timestamptz(6) NOT NULL, ativa boolean NOT NULL DEFAULT true,
 CONSTRAINT "ReservaAgenda_intervalo" CHECK(isfinite(inicio) AND isfinite(fim) AND fim>inicio),
 CONSTRAINT "ReservaAgenda_ocupacao_fkey" FOREIGN KEY("ocupacaoId","clinicaId",inicio,fim,ativa)
  REFERENCES "OcupacaoAgenda"(id,"clinicaId",inicio,fim,ativa) ON DELETE RESTRICT ON UPDATE CASCADE,
 UNIQUE("ocupacaoId","recursoTipo"),
 CONSTRAINT "ReservaAgenda_sem_sobreposicao" EXCLUDE USING gist
  ("clinicaId" WITH =,"recursoTipo" WITH =,"recursoId" WITH =,tstzrange(inicio,fim,'[)') WITH &&) WHERE (ativa)
);
CREATE INDEX "OcupacaoAgenda_clinicaId_inicio_id_idx" ON "OcupacaoAgenda" ("clinicaId",inicio,id);
CREATE FUNCTION validar_ocupacao_agenda() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW."profissionalId" IS NOT NULL AND NOT EXISTS(SELECT 1 FROM "Profissional" WHERE id=NEW."profissionalId" AND "clinicaId"=NEW."clinicaId") THEN
 RAISE EXCEPTION 'Profissional fora da clínica' USING ERRCODE='23514'; END IF;
 IF NEW."salaId" IS NOT NULL AND NOT EXISTS(SELECT 1 FROM "Sala" WHERE id=NEW."salaId" AND "clinicaId"=NEW."clinicaId") THEN
 RAISE EXCEPTION 'Sala fora da clínica' USING ERRCODE='23514'; END IF;
 IF NEW."pacienteId" IS NOT NULL AND NOT EXISTS(SELECT 1 FROM "Paciente" WHERE id=NEW."pacienteId" AND "clinicaId"=NEW."clinicaId") THEN
 RAISE EXCEPTION 'Paciente fora da clínica' USING ERRCODE='23514'; END IF;
 IF TG_OP='UPDATE' THEN
  IF (to_jsonb(NEW)-ARRAY['ativa','versao','liberadaEm','liberadaPorId','motivoLiberacao']) IS DISTINCT FROM
     (to_jsonb(OLD)-ARRAY['ativa','versao','liberadaEm','liberadaPorId','motivoLiberacao']) OR
     NOT OLD.ativa OR NEW.ativa OR NEW.versao<>OLD.versao+1 THEN
   RAISE EXCEPTION 'Ocupação exige nova identidade ou liberação integral' USING ERRCODE='42501'; END IF;
 END IF;
 RETURN NEW;
END;
$$;
CREATE TRIGGER ocupacao_agenda_validar BEFORE INSERT OR UPDATE ON "OcupacaoAgenda" FOR EACH ROW EXECUTE FUNCTION validar_ocupacao_agenda();
CREATE FUNCTION validar_recurso_reserva() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE origem "OcupacaoAgenda"%ROWTYPE; esperado uuid;
BEGIN
 SELECT * INTO origem FROM "OcupacaoAgenda" WHERE id=NEW."ocupacaoId";
 esperado := CASE NEW."recursoTipo" WHEN 'profissional' THEN origem."profissionalId" WHEN 'sala' THEN origem."salaId" WHEN 'paciente' THEN origem."pacienteId" END;
 IF esperado IS NULL OR esperado<>NEW."recursoId" THEN
 RAISE EXCEPTION 'Recurso não pertence à ocupação' USING ERRCODE='23514'; END IF;
 IF TG_OP='UPDATE' AND ((to_jsonb(NEW)-'ativa') IS DISTINCT FROM (to_jsonb(OLD)-'ativa') OR NOT OLD.ativa OR NEW.ativa) THEN
 RAISE EXCEPTION 'Reserva só permite liberação pela ocupação' USING ERRCODE='42501'; END IF;
 RETURN NEW;
END;
$$;
CREATE TRIGGER reserva_agenda_recurso BEFORE INSERT OR UPDATE ON "ReservaAgenda" FOR EACH ROW EXECUTE FUNCTION validar_recurso_reserva();
-- O commit exige o conjunto completo; não há ocupação vazia ou liberação parcial.
CREATE FUNCTION conferir_conjunto_reservas() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE chave uuid; origem "OcupacaoAgenda"%ROWTYPE; esperado integer; presente integer;
BEGIN
 IF TG_TABLE_NAME='OcupacaoAgenda' THEN chave:=NEW.id;
 ELSE chave:=CASE WHEN TG_OP='DELETE' THEN OLD."ocupacaoId" ELSE NEW."ocupacaoId" END; END IF;
 SELECT * INTO origem FROM "OcupacaoAgenda" WHERE id=chave;
 IF NOT FOUND THEN RETURN NULL; END IF;
 esperado := (origem."profissionalId" IS NOT NULL)::integer+(origem."salaId" IS NOT NULL)::integer+(origem."pacienteId" IS NOT NULL)::integer;
 SELECT count(*) INTO presente FROM "ReservaAgenda" WHERE "ocupacaoId"=chave;
 IF presente<>esperado THEN RAISE EXCEPTION 'Conjunto de reservas incompleto' USING ERRCODE='23514'; END IF;
 RETURN NULL;
END;
$$;
CREATE CONSTRAINT TRIGGER ocupacao_agenda_completa AFTER INSERT OR UPDATE ON "OcupacaoAgenda" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION conferir_conjunto_reservas();
CREATE CONSTRAINT TRIGGER reserva_agenda_completa AFTER INSERT OR UPDATE OR DELETE ON "ReservaAgenda" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION conferir_conjunto_reservas();
CREATE TABLE "EventoReservaAgenda" (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), "clinicaId" uuid NOT NULL, "ocupacaoId" uuid NOT NULL, "atorId" uuid NOT NULL,
 acao varchar(12) NOT NULL CHECK(acao IN ('reservar','liberar')), "ocorridoEm" timestamptz(6) NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX "EventoReservaAgenda_ocupacaoId_ocorridoEm_idx" ON "EventoReservaAgenda" ("ocupacaoId","ocorridoEm");
CREATE TRIGGER evento_reserva_imutavel BEFORE UPDATE OR DELETE ON "EventoReservaAgenda" FOR EACH STATEMENT EXECUTE FUNCTION impedir_mutacao_trilha();
CREATE TRIGGER evento_reserva_sem_truncate BEFORE TRUNCATE ON "EventoReservaAgenda" FOR EACH STATEMENT EXECUTE FUNCTION impedir_mutacao_trilha();
REVOKE ALL ON "OcupacaoAgenda","ReservaAgenda","EventoReservaAgenda" FROM PUBLIC;
