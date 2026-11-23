ALTER TABLE "Sessao" ADD COLUMN "remarcadaDeId" uuid UNIQUE;
ALTER TABLE "Sessao" ADD CONSTRAINT "Sessao_remarcadaDeId_fkey" FOREIGN KEY ("remarcadaDeId") REFERENCES "Sessao"(id) ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE "Sessao" ADD CHECK ("remarcadaDeId" IS NULL OR "remarcadaDeId"<>id);
CREATE TABLE "TransicaoSessao" (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), "clinicaId" uuid NOT NULL,"sessaoId" uuid NOT NULL,"atorId" uuid NOT NULL,
 anterior varchar(12) NOT NULL, atual varchar(12) NOT NULL, versao integer NOT NULL CHECK(versao>1),
 correcao boolean NOT NULL DEFAULT false, motivo varchar(300) NOT NULL CHECK(length(btrim(motivo)) BETWEEN 10 AND 300),
 "ocorridoEm" timestamptz(6) NOT NULL DEFAULT clock_timestamp(), UNIQUE("sessaoId",versao), CHECK(anterior<>atual)
);
CREATE TABLE "ComandoSessao" (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), "clinicaId" uuid NOT NULL,"sessaoId" uuid NOT NULL,"atorId" uuid NOT NULL,
 "chavePedido" uuid NOT NULL, "pedidoHash" char(64) NOT NULL, resultado jsonb NOT NULL CHECK(jsonb_typeof(resultado)='object'),
 "criadoEm" timestamptz(6) NOT NULL DEFAULT clock_timestamp(), UNIQUE("clinicaId","atorId","chavePedido")
);
CREATE TABLE "OutboxSessao" (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), "clinicaId" uuid NOT NULL,"sessaoId" uuid NOT NULL,
 tipo varchar(32) NOT NULL CHECK(tipo IN ('sessao_concluida','conclusao_corrigida')),
 "versaoSessao" integer NOT NULL CHECK("versaoSessao">1),"chaveNegocio" varchar(120) NOT NULL UNIQUE,
 payload jsonb NOT NULL CHECK(jsonb_typeof(payload)='object'),"criadoEm" timestamptz(6) NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX "TransicaoSessao_clinicaId_sessaoId_idx" ON "TransicaoSessao"("clinicaId","sessaoId");
CREATE INDEX "OutboxSessao_criadoEm_id_idx" ON "OutboxSessao"("criadoEm",id);
CREATE TRIGGER transicao_sessao_imutavel BEFORE UPDATE OR DELETE ON "TransicaoSessao" FOR EACH STATEMENT EXECUTE FUNCTION impedir_mutacao_trilha();
CREATE TRIGGER transicao_sessao_sem_truncate BEFORE TRUNCATE ON "TransicaoSessao" FOR EACH STATEMENT EXECUTE FUNCTION impedir_mutacao_trilha();
CREATE TRIGGER comando_sessao_imutavel BEFORE UPDATE OR DELETE ON "ComandoSessao" FOR EACH STATEMENT EXECUTE FUNCTION impedir_mutacao_trilha();
CREATE TRIGGER comando_sessao_sem_truncate BEFORE TRUNCATE ON "ComandoSessao" FOR EACH STATEMENT EXECUTE FUNCTION impedir_mutacao_trilha();
CREATE TRIGGER outbox_sessao_imutavel BEFORE UPDATE OR DELETE ON "OutboxSessao" FOR EACH STATEMENT EXECUTE FUNCTION impedir_mutacao_trilha();
CREATE TRIGGER outbox_sessao_sem_truncate BEFORE TRUNCATE ON "OutboxSessao" FOR EACH STATEMENT EXECUTE FUNCTION impedir_mutacao_trilha();
CREATE OR REPLACE FUNCTION preservar_identidade_sessao() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF (to_jsonb(NEW)-ARRAY['status','versao']) IS DISTINCT FROM (to_jsonb(OLD)-ARRAY['status','versao']) OR NEW.versao<>OLD.versao+1 OR NEW.status=OLD.status THEN
 RAISE EXCEPTION 'Identidade ou versão de sessão inválida' USING ERRCODE='42501'; END IF;
 IF OLD.status IN ('cancelado','remarcado') OR NEW.status='remarcado' AND OLD.status NOT IN ('agendado','confirmado') OR
 OLD.status IN ('compareceu','faltou') AND NEW.status NOT IN ('compareceu','faltou','cancelado') THEN
 RAISE EXCEPTION 'Transição de sessão inválida' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END;
$$;
CREATE FUNCTION conferir_transicao_sessao() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM "TransicaoSessao" t WHERE t."sessaoId"=NEW.id AND t."clinicaId"=NEW."clinicaId" AND t.versao=NEW.versao AND t.anterior=OLD.status AND t.atual=NEW.status AND (OLD.status NOT IN ('compareceu','faltou') OR t.correcao)) THEN
 RAISE EXCEPTION 'Transição exige trilha correspondente' USING ERRCODE='23514'; END IF;
 IF (NEW.status='compareceu' OR OLD.status='compareceu') AND NOT EXISTS(SELECT 1 FROM "OutboxSessao" o WHERE o."sessaoId"=NEW.id AND o."clinicaId"=NEW."clinicaId" AND o."versaoSessao"=NEW.versao) THEN
 RAISE EXCEPTION 'Conclusão exige evento transacional' USING ERRCODE='23514'; END IF;
 RETURN NULL;
END;
$$;
CREATE CONSTRAINT TRIGGER sessao_transicao_auditada AFTER UPDATE ON "Sessao" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION conferir_transicao_sessao();
CREATE FUNCTION conferir_linhagem_sessao() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE s "Sessao"%ROWTYPE; p "Sessao"%ROWTYPE; fonte uuid;
BEGIN
 fonte := CASE WHEN TG_OP='DELETE' THEN OLD."remarcadaDeId" ELSE NEW.id END;
 FOR s IN SELECT * FROM "Sessao" WHERE id=fonte OR (TG_OP<>'DELETE' AND id=CASE WHEN TG_OP='DELETE' THEN NULL ELSE NEW."remarcadaDeId" END) LOOP
 IF s.status='remarcado' AND NOT EXISTS(SELECT 1 FROM "Sessao" f WHERE f."remarcadaDeId"=s.id) THEN RAISE EXCEPTION 'Remarcação exige substituta' USING ERRCODE='23514'; END IF;
 IF s."remarcadaDeId" IS NOT NULL THEN
 SELECT * INTO p FROM "Sessao" WHERE id=s."remarcadaDeId";
 IF NOT FOUND OR p.status<>'remarcado' OR (p."clinicaId",p."pacienteId",p."profissionalId",p."servicoId",p.modalidade) IS DISTINCT FROM (s."clinicaId",s."pacienteId",s."profissionalId",s."servicoId",s.modalidade) THEN RAISE EXCEPTION 'Linhagem de remarcação inválida' USING ERRCODE='23514'; END IF;
 END IF;
 END LOOP;
 RETURN NULL;
END;
$$;
CREATE CONSTRAINT TRIGGER sessao_linhagem AFTER INSERT OR UPDATE OR DELETE ON "Sessao" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION conferir_linhagem_sessao();
REVOKE ALL ON "TransicaoSessao","ComandoSessao","OutboxSessao" FROM PUBLIC;
