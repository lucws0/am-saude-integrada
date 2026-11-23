CREATE EXTENSION IF NOT EXISTS btree_gist;
CREATE TABLE "RegraPreco" (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 "clinicaId" uuid NOT NULL REFERENCES "Clinica"(id) ON DELETE RESTRICT,
 "servicoId" uuid NOT NULL REFERENCES "Servico"(id) ON DELETE RESTRICT,
 "profissionalId" uuid REFERENCES "Profissional"(id) ON DELETE RESTRICT,
 "autorId" uuid NOT NULL REFERENCES "Usuario"(id) ON DELETE RESTRICT,
 "chavePedido" uuid NOT NULL,
 "pedidoHash" char(64) NOT NULL CHECK("pedidoHash" ~ '^[a-f0-9]{64}$'),
 "inicioEm" timestamptz(3) NOT NULL,
 "fimEm" timestamptz(3),
 "valorCentavos" integer NOT NULL CHECK("valorCentavos" BETWEEN 0 AND 999999999),
 "repasseTipo" varchar(16) NOT NULL CHECK("repasseTipo" IN ('fixo','percentual')),
 "repasseValor" integer NOT NULL CHECK("repasseValor">=0),
 "anteriorId" uuid UNIQUE REFERENCES "RegraPreco"(id) ON DELETE RESTRICT,
 versao integer NOT NULL DEFAULT 1 CHECK(versao>0),
 "criadoEm" timestamptz(3) NOT NULL DEFAULT clock_timestamp(),
 "encerradoEm" timestamptz(3),
 CHECK(isfinite("inicioEm") AND ("fimEm" IS NULL OR (isfinite("fimEm") AND "fimEm">"inicioEm"))),
 CHECK(("repasseTipo"='fixo' AND "repasseValor"<="valorCentavos") OR ("repasseTipo"='percentual' AND "repasseValor"<=10000)),
 UNIQUE("clinicaId","autorId","chavePedido")
);
ALTER TABLE "RegraPreco" ADD CONSTRAINT "RegraPreco_geral_sem_sobreposicao" EXCLUDE USING gist ("clinicaId" WITH =,"servicoId" WITH =,tstzrange("inicioEm","fimEm",'[)') WITH &&) WHERE ("profissionalId" IS NULL);
ALTER TABLE "RegraPreco" ADD CONSTRAINT "RegraPreco_especifica_sem_sobreposicao" EXCLUDE USING gist ("clinicaId" WITH =,"servicoId" WITH =,"profissionalId" WITH =,tstzrange("inicioEm","fimEm",'[)') WITH &&) WHERE ("profissionalId" IS NOT NULL);
CREATE INDEX "RegraPreco_listagem_idx" ON "RegraPreco"("clinicaId","servicoId","criadoEm",id);
CREATE FUNCTION preservar_regra_preco() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE pai "RegraPreco";
BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Regra comercial sujeita a historico'; END IF;
 IF TG_OP='UPDATE' THEN
  IF (to_jsonb(NEW)-ARRAY['fimEm','versao','encerradoEm']) IS DISTINCT FROM (to_jsonb(OLD)-ARRAY['fimEm','versao','encerradoEm']) OR OLD."fimEm" IS NOT NULL OR NEW."fimEm" IS NULL OR NEW."fimEm"<=clock_timestamp() OR NEW."fimEm"<=OLD."inicioEm" OR NEW.versao<>OLD.versao+1 THEN RAISE EXCEPTION 'Preco exige sucessora futura'; END IF;
  NEW."encerradoEm"=clock_timestamp();RETURN NEW;
 END IF;
 IF NEW.versao<>1 OR NEW."encerradoEm" IS NOT NULL THEN RAISE EXCEPTION 'Estado inicial comercial invalido'; END IF;
 IF NOT EXISTS(SELECT 1 FROM "Servico" s WHERE s.id=NEW."servicoId" AND s."clinicaId"=NEW."clinicaId") OR NOT EXISTS(SELECT 1 FROM "Usuario" u WHERE u.id=NEW."autorId" AND u."clinicaId"=NEW."clinicaId") OR (NEW."profissionalId" IS NOT NULL AND NOT EXISTS(SELECT 1 FROM "Profissional" p WHERE p.id=NEW."profissionalId" AND p."clinicaId"=NEW."clinicaId")) THEN RAISE EXCEPTION 'Contexto comercial divergente'; END IF;
 IF NEW."profissionalId" IS NOT NULL AND NOT EXISTS(SELECT 1 FROM "Servico" s JOIN "HabilitacaoProfissional" h ON h."profissionalId"=NEW."profissionalId" AND h.especialidade::text=s.especialidade WHERE s.id=NEW."servicoId" AND ((h.especialidade='psicologia' AND h.conselho='CRP') OR (h.especialidade='fisioterapia' AND h.conselho='CREFITO'))) THEN RAISE EXCEPTION 'Especialidade comercial incompativel'; END IF;
 IF NEW."anteriorId" IS NOT NULL THEN
  SELECT * INTO pai FROM "RegraPreco" WHERE id=NEW."anteriorId";
  IF NOT FOUND OR (pai."clinicaId",pai."servicoId",pai."profissionalId",pai."fimEm") IS DISTINCT FROM (NEW."clinicaId",NEW."servicoId",NEW."profissionalId",NEW."inicioEm") OR pai."encerradoEm" IS NULL THEN RAISE EXCEPTION 'Sucessora comercial incompativel'; END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER "RegraPreco_preservar" BEFORE INSERT OR UPDATE OR DELETE ON "RegraPreco" FOR EACH ROW EXECUTE FUNCTION preservar_regra_preco();
CREATE FUNCTION conferir_sucessora_preco() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW."encerradoEm" IS NOT NULL AND NOT EXISTS(SELECT 1 FROM "RegraPreco" r WHERE r."anteriorId"=NEW.id AND r."inicioEm"=NEW."fimEm") THEN RAISE EXCEPTION 'Encerramento exige sucessora na mesma transacao'; END IF;RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER "RegraPreco_sucessora" AFTER UPDATE ON "RegraPreco" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION conferir_sucessora_preco();
CREATE TABLE "SnapshotPreco" (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 "clinicaId" uuid NOT NULL REFERENCES "Clinica"(id) ON DELETE RESTRICT,
 "autorId" uuid NOT NULL REFERENCES "Usuario"(id) ON DELETE RESTRICT,
 "regraPrecoId" uuid NOT NULL REFERENCES "RegraPreco"(id) ON DELETE RESTRICT,
 "servicoId" uuid NOT NULL REFERENCES "Servico"(id) ON DELETE RESTRICT,
 "profissionalId" uuid NOT NULL REFERENCES "Profissional"(id) ON DELETE RESTRICT,
 "chavePedido" uuid NOT NULL,
 "pedidoHash" char(64) NOT NULL CHECK("pedidoHash" ~ '^[a-f0-9]{64}$'),
 conteudo jsonb NOT NULL,
 "criadoEm" timestamptz(3) NOT NULL DEFAULT clock_timestamp(),
 UNIQUE("clinicaId","chavePedido")
);
CREATE FUNCTION preservar_snapshot_preco() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE r "RegraPreco"; c jsonb; instante timestamptz;
BEGIN
 IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'Snapshot comercial imutavel'; END IF;
 SELECT * INTO r FROM "RegraPreco" WHERE id=NEW."regraPrecoId"; c=NEW.conteudo;
 IF NOT FOUND OR jsonb_typeof(c)<>'object' OR (SELECT count(*) FROM jsonb_object_keys(c))<>12 OR
 (r."clinicaId",r."servicoId") IS DISTINCT FROM (NEW."clinicaId",NEW."servicoId") OR (r."profissionalId" IS NOT NULL AND r."profissionalId"<>NEW."profissionalId") OR
 NOT EXISTS(SELECT 1 FROM "Profissional" p WHERE p.id=NEW."profissionalId" AND p."clinicaId"=NEW."clinicaId") OR NOT EXISTS(SELECT 1 FROM "Usuario" u WHERE u.id=NEW."autorId" AND u."clinicaId"=NEW."clinicaId") THEN RAISE EXCEPTION 'Contexto de snapshot invalido'; END IF;
 IF NOT EXISTS(SELECT 1 FROM "Servico" s JOIN "HabilitacaoProfissional" h ON h."profissionalId"=NEW."profissionalId" AND h.especialidade::text=s.especialidade WHERE s.id=NEW."servicoId" AND ((h.especialidade='psicologia' AND h.conselho='CRP') OR (h.especialidade='fisioterapia' AND h.conselho='CREFITO'))) THEN RAISE EXCEPTION 'Especialidade de snapshot incompativel'; END IF;
 IF NOT(c ?& ARRAY['formato','moeda','regraPrecoId','clinicaId','servicoId','profissionalId','instante','origem','inicioEm','fimEm','valorCentavos','repasse']) OR jsonb_typeof(c->'repasse') IS DISTINCT FROM 'object' OR (SELECT count(*) FROM jsonb_object_keys(c->'repasse'))<>2 OR jsonb_typeof(c->'repasse'->(CASE WHEN r."repasseTipo"='fixo' THEN 'valorCentavos' ELSE 'pontosBase' END)) IS DISTINCT FROM 'number' THEN RAISE EXCEPTION 'Formato de snapshot invalido'; END IF;
 IF c->>'formato' IS DISTINCT FROM '1' OR c->>'moeda' IS DISTINCT FROM 'BRL' OR c->>'regraPrecoId' IS DISTINCT FROM r.id::text OR c->>'clinicaId' IS DISTINCT FROM NEW."clinicaId"::text OR c->>'servicoId' IS DISTINCT FROM NEW."servicoId"::text OR c->>'profissionalId' IS DISTINCT FROM NEW."profissionalId"::text OR jsonb_typeof(c->'valorCentavos') IS DISTINCT FROM 'number' OR (c->>'valorCentavos')::integer IS DISTINCT FROM r."valorCentavos" OR (c->>'inicioEm')::timestamptz IS DISTINCT FROM r."inicioEm" OR (c->>'fimEm')::timestamptz IS DISTINCT FROM r."fimEm" OR c->>'origem' IS DISTINCT FROM (CASE WHEN r."profissionalId" IS NULL THEN 'servico' ELSE 'profissional_servico' END) OR c->'repasse'->>'tipo' IS DISTINCT FROM r."repasseTipo" OR (c->'repasse'->>(CASE WHEN r."repasseTipo"='fixo' THEN 'valorCentavos' ELSE 'pontosBase' END))::integer IS DISTINCT FROM r."repasseValor" THEN RAISE EXCEPTION 'Conteudo de snapshot divergente'; END IF;
 instante=(c->>'instante')::timestamptz;
 IF instante IS NULL OR instante<r."inicioEm" OR (r."fimEm" IS NOT NULL AND instante>=r."fimEm") THEN RAISE EXCEPTION 'Snapshot fora da vigencia'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER "SnapshotPreco_preservar" BEFORE INSERT OR UPDATE OR DELETE ON "SnapshotPreco" FOR EACH ROW EXECUTE FUNCTION preservar_snapshot_preco();
CREATE TABLE "EventoFinanceiro" (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 "clinicaId" uuid NOT NULL REFERENCES "Clinica"(id) ON DELETE RESTRICT,
 "atorId" uuid NOT NULL REFERENCES "Usuario"(id) ON DELETE RESTRICT,
 recurso varchar(24) NOT NULL CHECK(recurso IN ('regra_preco','snapshot_preco')),
 "registroId" uuid NOT NULL,
 acao varchar(16) NOT NULL CHECK(acao IN ('criar','substituir','aplicar')),
 "correlacaoId" uuid NOT NULL,
 "ocorridoEm" timestamptz(3) NOT NULL DEFAULT clock_timestamp()
);
CREATE FUNCTION evento_financeiro_imutavel() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'Evento financeiro imutavel'; END $$;
CREATE TRIGGER "EventoFinanceiro_imutavel" BEFORE UPDATE OR DELETE ON "EventoFinanceiro" FOR EACH ROW EXECUTE FUNCTION evento_financeiro_imutavel();
REVOKE ALL ON "RegraPreco","SnapshotPreco","EventoFinanceiro" FROM PUBLIC;
