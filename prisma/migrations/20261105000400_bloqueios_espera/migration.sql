CREATE TABLE "BloqueioAgenda" (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), "clinicaId" uuid NOT NULL REFERENCES "Clinica"(id) ON DELETE RESTRICT,
 "ocupacaoId" uuid NOT NULL UNIQUE REFERENCES "OcupacaoAgenda"(id) ON DELETE RESTRICT,
 motivo varchar(16) NOT NULL CHECK(motivo IN ('ausencia','reuniao','manutencao','outro')),
 "criadoPorId" uuid NOT NULL, "criadoEm" timestamptz(3) NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE "EntradaEspera" (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), "clinicaId" uuid NOT NULL REFERENCES "Clinica"(id) ON DELETE RESTRICT,
 "pacienteId" uuid NOT NULL REFERENCES "Paciente"(id) ON DELETE RESTRICT,
 "profissionalId" uuid NOT NULL REFERENCES "Profissional"(id) ON DELETE RESTRICT,
 "servicoId" uuid NOT NULL REFERENCES "Servico"(id) ON DELETE RESTRICT,
 modalidade varchar(12) NOT NULL CHECK(modalidade IN ('presencial','online')),
 prioridade integer NOT NULL DEFAULT 2 CHECK(prioridade BETWEEN 1 AND 3), preferencias jsonb NOT NULL CHECK(jsonb_typeof(preferencias)='object'),
 status varchar(12) NOT NULL DEFAULT 'aguardando' CHECK(status IN ('aguardando','contatado','convertido','cancelado')),
 "sessaoId" uuid UNIQUE REFERENCES "Sessao"(id) ON DELETE RESTRICT,
 versao integer NOT NULL DEFAULT 1 CHECK(versao>0), "criadoPorId" uuid NOT NULL, "criadoEm" timestamptz(3) NOT NULL DEFAULT clock_timestamp(),
 CHECK((status='convertido')=("sessaoId" IS NOT NULL))
);
CREATE INDEX "EntradaEspera_clinicaId_status_prioridade_criadoEm_id_idx" ON "EntradaEspera" ("clinicaId",status,prioridade,"criadoEm",id);
CREATE TABLE "ComandoApoioAgenda" (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), "clinicaId" uuid NOT NULL, "atorId" uuid NOT NULL, "chavePedido" uuid NOT NULL,
 "pedidoHash" char(64) NOT NULL CHECK("pedidoHash" ~ '^[a-f0-9]{64}$'), resultado jsonb NOT NULL CHECK(jsonb_typeof(resultado)='object'),
 "criadoEm" timestamptz(3) NOT NULL DEFAULT clock_timestamp(), UNIQUE("clinicaId","atorId","chavePedido")
);
CREATE TABLE "EventoApoioAgenda" (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), "clinicaId" uuid NOT NULL, recurso varchar(12) NOT NULL CHECK(recurso IN ('bloqueio','espera')),
 "registroId" uuid NOT NULL, "atorId" uuid NOT NULL, acao varchar(16) NOT NULL CHECK(acao IN ('criar','liberar','alterar','converter')),
 versao integer NOT NULL CHECK(versao>0), dados jsonb NOT NULL CHECK(jsonb_typeof(dados)='object'),
 "ocorridoEm" timestamptz(3) NOT NULL DEFAULT clock_timestamp(), UNIQUE(recurso,"registroId",versao)
);
CREATE INDEX "EventoApoioAgenda_clinicaId_recurso_registroId_ocorridoEm_idx" ON "EventoApoioAgenda" ("clinicaId",recurso,"registroId","ocorridoEm");
CREATE FUNCTION conferir_bloqueio_agenda() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM "OcupacaoAgenda" o WHERE o.id=NEW."ocupacaoId" AND o.tipo='bloqueio' AND o."referenciaId"=NEW.id AND o."clinicaId"=NEW."clinicaId" AND o."registradoPorId"=NEW."criadoPorId") THEN
 RAISE EXCEPTION 'Bloqueio incompatível com ocupação' USING ERRCODE='23514'; END IF; RETURN NEW; END; $$;
CREATE TRIGGER bloqueio_coerente BEFORE INSERT ON "BloqueioAgenda" FOR EACH ROW EXECUTE FUNCTION conferir_bloqueio_agenda();
CREATE TRIGGER bloqueio_imutavel BEFORE UPDATE ON "BloqueioAgenda" FOR EACH STATEMENT EXECUTE FUNCTION impedir_mutacao_trilha();
CREATE FUNCTION conferir_entrada_espera() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM "Paciente" p JOIN "Profissional" f ON f.id=NEW."profissionalId" JOIN "Servico" s ON s.id=NEW."servicoId" WHERE p.id=NEW."pacienteId" AND p."clinicaId"=NEW."clinicaId" AND f."clinicaId"=NEW."clinicaId" AND s."clinicaId"=NEW."clinicaId") THEN
 RAISE EXCEPTION 'Espera fora da clínica' USING ERRCODE='23514'; END IF;
 IF TG_OP='INSERT' AND (NEW.status<>'aguardando' OR NEW.versao<>1 OR NEW."sessaoId" IS NOT NULL) THEN RAISE EXCEPTION 'Estado inicial inválido' USING ERRCODE='23514'; END IF;
 IF TG_OP='UPDATE' AND ((to_jsonb(NEW)-ARRAY['status','prioridade','preferencias','sessaoId','versao']) IS DISTINCT FROM (to_jsonb(OLD)-ARRAY['status','prioridade','preferencias','sessaoId','versao']) OR NEW.versao<>OLD.versao+1 OR OLD.status IN ('convertido','cancelado')) THEN RAISE EXCEPTION 'Alteração de espera inválida' USING ERRCODE='42501'; END IF;
 IF NEW."sessaoId" IS NOT NULL AND NOT EXISTS (SELECT 1 FROM "Sessao" s WHERE s.id=NEW."sessaoId" AND (s."clinicaId",s."pacienteId",s."profissionalId",s."servicoId",s.modalidade)=(NEW."clinicaId",NEW."pacienteId",NEW."profissionalId",NEW."servicoId",NEW.modalidade)) THEN RAISE EXCEPTION 'Sessão incompatível com espera' USING ERRCODE='23514'; END IF;
 RETURN NEW; END; $$;
CREATE TRIGGER espera_coerente BEFORE INSERT OR UPDATE ON "EntradaEspera" FOR EACH ROW EXECUTE FUNCTION conferir_entrada_espera();
CREATE FUNCTION conferir_trilha_espera() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM "EventoApoioAgenda" e WHERE e.recurso='espera' AND e."registroId"=NEW.id AND e."clinicaId"=NEW."clinicaId" AND e.versao=NEW.versao) THEN RAISE EXCEPTION 'Espera sem trilha' USING ERRCODE='23514'; END IF; RETURN NULL; END; $$;
CREATE CONSTRAINT TRIGGER espera_trilha AFTER INSERT OR UPDATE ON "EntradaEspera" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION conferir_trilha_espera();
CREATE TRIGGER comando_apoio_imutavel BEFORE UPDATE OR DELETE ON "ComandoApoioAgenda" FOR EACH STATEMENT EXECUTE FUNCTION impedir_mutacao_trilha();
CREATE TRIGGER comando_apoio_sem_truncate BEFORE TRUNCATE ON "ComandoApoioAgenda" FOR EACH STATEMENT EXECUTE FUNCTION impedir_mutacao_trilha();
CREATE TRIGGER evento_apoio_imutavel BEFORE UPDATE OR DELETE ON "EventoApoioAgenda" FOR EACH STATEMENT EXECUTE FUNCTION impedir_mutacao_trilha();
CREATE TRIGGER evento_apoio_sem_truncate BEFORE TRUNCATE ON "EventoApoioAgenda" FOR EACH STATEMENT EXECUTE FUNCTION impedir_mutacao_trilha();
REVOKE ALL ON "BloqueioAgenda","EntradaEspera","ComandoApoioAgenda","EventoApoioAgenda" FROM PUBLIC;
