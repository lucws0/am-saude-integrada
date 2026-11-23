CREATE TABLE "Sessao" (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 "clinicaId" uuid NOT NULL REFERENCES "Clinica"(id) ON DELETE RESTRICT,
 "pacienteId" uuid NOT NULL REFERENCES "Paciente"(id) ON DELETE RESTRICT,
 "profissionalId" uuid NOT NULL REFERENCES "Profissional"(id) ON DELETE RESTRICT,
 "servicoId" uuid NOT NULL REFERENCES "Servico"(id) ON DELETE RESTRICT,
 "salaId" uuid REFERENCES "Sala"(id) ON DELETE RESTRICT,
 "ocupacaoId" uuid NOT NULL UNIQUE REFERENCES "OcupacaoAgenda"(id) ON DELETE RESTRICT,
 inicio timestamptz(6) NOT NULL, fim timestamptz(6) NOT NULL,
 modalidade varchar(12) NOT NULL CHECK(modalidade IN ('presencial','online')),
 status varchar(12) NOT NULL DEFAULT 'agendado' CHECK(status IN ('agendado','confirmado','compareceu','faltou','cancelado','remarcado')),
 snapshot jsonb NOT NULL CHECK(jsonb_typeof(snapshot)='object'),
 "linkTeleatendimentoCifrado" jsonb,
 "chavePedido" uuid NOT NULL, "pedidoHash" char(64) NOT NULL CHECK("pedidoHash" ~ '^[0-9a-f]{64}$'),
 "registradoPorId" uuid NOT NULL, "criadoEm" timestamptz(6) NOT NULL DEFAULT clock_timestamp(), versao integer NOT NULL DEFAULT 1 CHECK(versao>0),
 CHECK(isfinite(inicio) AND isfinite(fim) AND fim>inicio),
 CHECK((modalidade='presencial' AND "salaId" IS NOT NULL AND "linkTeleatendimentoCifrado" IS NULL) OR
       (modalidade='online' AND "salaId" IS NULL AND "linkTeleatendimentoCifrado" IS NOT NULL AND jsonb_typeof("linkTeleatendimentoCifrado")='object')),
 UNIQUE("clinicaId","registradoPorId","chavePedido")
);
CREATE INDEX "Sessao_clinicaId_inicio_id_idx" ON "Sessao" ("clinicaId",inicio,id);
CREATE INDEX "Sessao_profissionalId_inicio_idx" ON "Sessao" ("profissionalId",inicio);
CREATE FUNCTION conferir_sessao_ocupacao() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE s "Sessao"%ROWTYPE; o "OcupacaoAgenda"%ROWTYPE;
BEGIN
 IF TG_TABLE_NAME='Sessao' THEN SELECT * INTO s FROM "Sessao" WHERE id=NEW.id;
 ELSE SELECT * INTO s FROM "Sessao" WHERE "ocupacaoId"=NEW.id; END IF;
 IF NOT FOUND THEN RETURN NULL; END IF;
 SELECT * INTO o FROM "OcupacaoAgenda" WHERE id=s."ocupacaoId";
 IF NOT FOUND OR o.tipo<>'sessao' OR o."referenciaId"<>s.id OR
 (o."clinicaId",o."pacienteId",o."profissionalId",o."salaId",o.inicio,o.fim,o.ativa) IS DISTINCT FROM
 (s."clinicaId",s."pacienteId",s."profissionalId",s."salaId",s.inicio,s.fim,(s.status NOT IN ('cancelado','remarcado'))) THEN
 RAISE EXCEPTION 'Sessão e ocupação divergentes' USING ERRCODE='23514'; END IF;
 IF NOT EXISTS(SELECT 1 FROM "Servico" WHERE id=s."servicoId" AND "clinicaId"=s."clinicaId") THEN
 RAISE EXCEPTION 'Serviço fora da clínica' USING ERRCODE='23514'; END IF;
 RETURN NULL;
END;
$$;
CREATE CONSTRAINT TRIGGER sessao_ocupacao_coerente AFTER INSERT OR UPDATE ON "Sessao" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION conferir_sessao_ocupacao();
CREATE CONSTRAINT TRIGGER ocupacao_sessao_coerente AFTER INSERT OR UPDATE ON "OcupacaoAgenda" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION conferir_sessao_ocupacao();
CREATE FUNCTION preservar_identidade_sessao() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF (to_jsonb(NEW)-ARRAY['status','versao']) IS DISTINCT FROM (to_jsonb(OLD)-ARRAY['status','versao']) OR NEW.versao<>OLD.versao+1 THEN
 RAISE EXCEPTION 'Sessão exige sucessora para remarcação' USING ERRCODE='42501'; END IF;
 RETURN NEW;
END;
$$;
CREATE TRIGGER sessao_identidade BEFORE UPDATE ON "Sessao" FOR EACH ROW EXECUTE FUNCTION preservar_identidade_sessao();
CREATE TABLE "EventoSessaoAgenda" (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), "clinicaId" uuid NOT NULL,"sessaoId" uuid NOT NULL,"atorId" uuid NOT NULL,
 acao varchar(20) NOT NULL CHECK(acao IN ('agendar','ler_link')), "ocorridoEm" timestamptz(6) NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX "EventoSessaoAgenda_sessaoId_ocorridoEm_idx" ON "EventoSessaoAgenda" ("sessaoId","ocorridoEm");
CREATE TRIGGER evento_sessao_imutavel BEFORE UPDATE OR DELETE ON "EventoSessaoAgenda" FOR EACH STATEMENT EXECUTE FUNCTION impedir_mutacao_trilha();
CREATE TRIGGER evento_sessao_sem_truncate BEFORE TRUNCATE ON "EventoSessaoAgenda" FOR EACH STATEMENT EXECUTE FUNCTION impedir_mutacao_trilha();
REVOKE ALL ON "Sessao","EventoSessaoAgenda" FROM PUBLIC;
