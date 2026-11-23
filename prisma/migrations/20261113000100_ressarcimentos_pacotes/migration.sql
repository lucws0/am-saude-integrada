-- Integração central 13/11/2026: sem ativação operacional ou efeito monetário.
-- Fragmento reservado ao main: mover para migration NOVA 20261113000100 após revisão.
-- Não foi aplicado por este agente. Nenhum efeito em razões financeiros existentes.
CREATE TABLE "PropostaRessarcimentoPacote" (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 "clinicaId" uuid NOT NULL REFERENCES "Clinica"(id) ON DELETE RESTRICT,
 "pacoteId" uuid NOT NULL REFERENCES "Pacote"(id) ON DELETE RESTRICT,
 "autorId" uuid NOT NULL REFERENCES "Usuario"(id) ON DELETE RESTRICT,
 "chavePedido" uuid NOT NULL,
 "pedidoHash" char(64) NOT NULL CHECK("pedidoHash" ~ '^[a-f0-9]{64}$'),
 versao integer NOT NULL CHECK(versao>0),
 "fonteHash" char(64) NOT NULL CHECK("fonteHash" ~ '^[a-f0-9]{64}$'),
 "propostaHash" char(64) NOT NULL CHECK("propostaHash" ~ '^[a-f0-9]{64}$'),
 "valorSolicitadoCentavos" integer NOT NULL CHECK("valorSolicitadoCentavos">=0),
 "tetoExternoCentavos" integer NOT NULL CHECK("tetoExternoCentavos">=0 AND "valorSolicitadoCentavos"<="tetoExternoCentavos"),
 conteudo jsonb NOT NULL CHECK((jsonb_typeof(conteudo)='object' AND conteudo->>'natureza'='proposta_sem_efeito_financeiro' AND conteudo->>'politicaComercial'='ausente') IS TRUE),
 "emissaoTx" bigint NOT NULL DEFAULT txid_current(),
 "criadoEm" timestamptz(3) NOT NULL DEFAULT clock_timestamp(),
 UNIQUE("pacoteId",versao), UNIQUE("clinicaId","autorId","chavePedido")
);
CREATE INDEX "PropostaRessarcimentoPacote_consulta" ON "PropostaRessarcimentoPacote"("clinicaId","pacoteId",versao DESC);
CREATE TABLE "AprovacaoRessarcimentoPacote" (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 "clinicaId" uuid NOT NULL REFERENCES "Clinica"(id) ON DELETE RESTRICT,
 "propostaId" uuid NOT NULL UNIQUE REFERENCES "PropostaRessarcimentoPacote"(id) ON DELETE RESTRICT,
 "autorId" uuid NOT NULL REFERENCES "Usuario"(id) ON DELETE RESTRICT,
 "chavePedido" uuid NOT NULL,
 "pedidoHash" char(64) NOT NULL CHECK("pedidoHash" ~ '^[a-f0-9]{64}$'),
 "fonteHash" char(64) NOT NULL CHECK("fonteHash" ~ '^[a-f0-9]{64}$'),
 "propostaHash" char(64) NOT NULL CHECK("propostaHash" ~ '^[a-f0-9]{64}$'),
 "referenciaConferida" varchar(160) NOT NULL,
 "emissaoTx" bigint NOT NULL DEFAULT txid_current(),
 "criadoEm" timestamptz(3) NOT NULL DEFAULT clock_timestamp(),
 UNIQUE("clinicaId","autorId","chavePedido")
);
CREATE TABLE "AuditoriaRessarcimentoPacote" (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 "clinicaId" uuid NOT NULL REFERENCES "Clinica"(id) ON DELETE RESTRICT,
 "atorId" uuid NOT NULL REFERENCES "Usuario"(id) ON DELETE RESTRICT,
 "registroId" uuid NOT NULL,
 "correlacaoId" uuid NOT NULL,
 acao varchar(16) NOT NULL CHECK(acao IN ('solicitar','aprovar')),
 "emissaoTx" bigint NOT NULL DEFAULT txid_current(),
 "criadoEm" timestamptz(3) NOT NULL DEFAULT clock_timestamp(),
 UNIQUE("registroId",acao)
);
CREATE FUNCTION proteger_ressarcimento_pacote() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE p "PropostaRessarcimentoPacote"; v integer;
BEGIN
 IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'Registro de ressarcimento imutavel'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('recebiveis:'||NEW."clinicaId"::text,0));
 IF NEW."emissaoTx"<>txid_current() OR NOT admin_ajuste_pacote(NEW."autorId",NEW."clinicaId") THEN RAISE EXCEPTION 'Admin atual obrigatorio'; END IF;
 IF TG_TABLE_NAME='PropostaRessarcimentoPacote' THEN
   IF NOT EXISTS(SELECT 1 FROM "Pacote" WHERE id=NEW."pacoteId" AND "clinicaId"=NEW."clinicaId") THEN RAISE EXCEPTION 'Pacote fora do tenant'; END IF;
   SELECT COALESCE(max(versao),0)+1 INTO v FROM "PropostaRessarcimentoPacote" WHERE "pacoteId"=NEW."pacoteId";
   IF NEW.versao<>v THEN RAISE EXCEPTION 'Versao divergente'; END IF;
 ELSE
   SELECT * INTO p FROM "PropostaRessarcimentoPacote" WHERE id=NEW."propostaId" AND "clinicaId"=NEW."clinicaId";
   IF NOT FOUND OR NEW."fonteHash"<>p."fonteHash" OR NEW."propostaHash"<>p."propostaHash" OR NEW."referenciaConferida"<>p.id::text||'/v'||p.versao::text THEN RAISE EXCEPTION 'Referencia divergente'; END IF;
   IF EXISTS(SELECT 1 FROM "PropostaRessarcimentoPacote" WHERE "pacoteId"=p."pacoteId" AND versao>p.versao) THEN RAISE EXCEPTION 'Proposta superada'; END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER "PropostaRessarcimentoPacote_proteger" BEFORE INSERT OR UPDATE OR DELETE ON "PropostaRessarcimentoPacote" FOR EACH ROW EXECUTE FUNCTION proteger_ressarcimento_pacote();
CREATE TRIGGER "AprovacaoRessarcimentoPacote_proteger" BEFORE INSERT OR UPDATE OR DELETE ON "AprovacaoRessarcimentoPacote" FOR EACH ROW EXECUTE FUNCTION proteger_ressarcimento_pacote();
CREATE FUNCTION proteger_auditoria_ressarcimento_pacote() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE ok boolean;
BEGIN
 IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'Auditoria imutavel'; END IF;
 IF NEW."emissaoTx"<>txid_current() THEN RAISE EXCEPTION 'Auditoria fora da transacao'; END IF;
 IF NEW.acao='solicitar' THEN
   SELECT EXISTS(SELECT 1 FROM "PropostaRessarcimentoPacote" p WHERE p.id=NEW."registroId" AND p."clinicaId"=NEW."clinicaId" AND p."autorId"=NEW."atorId" AND p."chavePedido"=NEW."correlacaoId" AND p."emissaoTx"=txid_current()) INTO ok;
 ELSE
   SELECT EXISTS(SELECT 1 FROM "AprovacaoRessarcimentoPacote" p WHERE p.id=NEW."registroId" AND p."clinicaId"=NEW."clinicaId" AND p."autorId"=NEW."atorId" AND p."chavePedido"=NEW."correlacaoId" AND p."emissaoTx"=txid_current()) INTO ok;
 END IF;
 IF NOT ok THEN RAISE EXCEPTION 'Auditoria sem origem compativel'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER "AuditoriaRessarcimentoPacote_proteger" BEFORE INSERT OR UPDATE OR DELETE ON "AuditoriaRessarcimentoPacote" FOR EACH ROW EXECUTE FUNCTION proteger_auditoria_ressarcimento_pacote();
CREATE FUNCTION exigir_auditoria_ressarcimento_pacote() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM "AuditoriaRessarcimentoPacote" a WHERE a."registroId"=NEW.id AND a."clinicaId"=NEW."clinicaId" AND a."atorId"=NEW."autorId" AND a."correlacaoId"=NEW."chavePedido" AND a."emissaoTx"=txid_current() AND a.acao=CASE WHEN TG_TABLE_NAME='PropostaRessarcimentoPacote' THEN 'solicitar' ELSE 'aprovar' END) THEN RAISE EXCEPTION 'Auditoria transacional obrigatoria'; END IF;
 RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER "PropostaRessarcimentoPacote_auditar" AFTER INSERT ON "PropostaRessarcimentoPacote" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION exigir_auditoria_ressarcimento_pacote();
CREATE CONSTRAINT TRIGGER "AprovacaoRessarcimentoPacote_auditar" AFTER INSERT ON "AprovacaoRessarcimentoPacote" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION exigir_auditoria_ressarcimento_pacote();
REVOKE ALL ON "PropostaRessarcimentoPacote","AprovacaoRessarcimentoPacote","AuditoriaRessarcimentoPacote" FROM PUBLIC;
