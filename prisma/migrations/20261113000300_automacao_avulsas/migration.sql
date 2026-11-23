-- Integração central 13/11/2026: sem ativação operacional ou efeito monetário.
-- Fragmento reservado para integração pelo main; não foi aplicado por este agente.
CREATE TABLE "ConfiguracaoAutomacaoAvulsa" (
  id uuid PRIMARY KEY,
  "clinicaId" uuid NOT NULL REFERENCES "Clinica"(id),
  "eventoId" uuid NOT NULL REFERENCES "OutboxSessao"(id),
  versao integer NOT NULL CHECK (versao > 0),
  condicoes jsonb NOT NULL CHECK ((jsonb_typeof(condicoes)='object'
    AND condicoes->>'escopo'='evento_unico'
    AND condicoes->>'confirmarPagadorVerificado'='true'
    AND condicoes->>'eventoId'="eventoId"::text
    AND condicoes ?& ARRAY['pacienteId','servicoId','profissionalId','versaoSessao','regraPrecoId','valorCentavos','pagador','vencimento']
    AND jsonb_typeof(condicoes->'valorCentavos')='number'
    AND (condicoes->>'valorCentavos')::numeric BETWEEN 1 AND 2147483647
    AND (condicoes->>'valorCentavos')::numeric=trunc((condicoes->>'valorCentavos')::numeric)
    AND condicoes->'pagador'->>'tipo' IN ('paciente','responsavel')
    AND (condicoes->'pagador'->>'tipo'='paciente' OR condicoes->'pagador' ? 'responsavelId')) IS TRUE),
  "autorId" uuid NOT NULL REFERENCES "Usuario"(id),
  "chavePedido" uuid NOT NULL,
  "pedidoHash" char(64) NOT NULL CHECK ("pedidoHash" ~ '^[a-f0-9]{64}$'),
  "criadoEm" timestamptz(3) NOT NULL DEFAULT clock_timestamp(),
  UNIQUE ("clinicaId","eventoId",versao),
  UNIQUE ("clinicaId","autorId","chavePedido"),
  UNIQUE ("clinicaId",id)
);
CREATE TABLE "AtivacaoAutomacaoAvulsa" (
  id uuid PRIMARY KEY,
  "clinicaId" uuid NOT NULL REFERENCES "Clinica"(id),
  "configuracaoId" uuid NOT NULL,
  "autorId" uuid NOT NULL REFERENCES "Usuario"(id),
  "chavePedido" uuid NOT NULL,
  "pedidoHash" char(64) NOT NULL CHECK ("pedidoHash" ~ '^[a-f0-9]{64}$'),
  "fonteConferida" char(64) NOT NULL CHECK ("fonteConferida" ~ '^[a-f0-9]{64}$'),
  "criadoEm" timestamptz(3) NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY ("clinicaId","configuracaoId") REFERENCES "ConfiguracaoAutomacaoAvulsa"("clinicaId",id),
  UNIQUE ("clinicaId","configuracaoId"),
  UNIQUE ("clinicaId","autorId","chavePedido")
);
CREATE FUNCTION proteger_automacao_avulsas() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE c "ConfiguracaoAutomacaoAvulsa";
BEGIN
  IF TG_OP <> 'INSERT' THEN RAISE EXCEPTION 'Historico de automacao imutavel'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('recebiveis:'||NEW."clinicaId"::text,0));
  IF NOT admin_correcao_avulsa(NEW."autorId",NEW."clinicaId") THEN RAISE EXCEPTION 'Automacao exige admin atual'; END IF;
  IF TG_TABLE_NAME='ConfiguracaoAutomacaoAvulsa' THEN
    IF NOT EXISTS(SELECT 1 FROM "OutboxSessao" e JOIN "Sessao" s ON s.id=e."sessaoId" AND s."clinicaId"=e."clinicaId"
      WHERE e.id=NEW."eventoId" AND e."clinicaId"=NEW."clinicaId" AND e.tipo='sessao_concluida'
      AND e."chaveNegocio"='conclusao:'||s.id::text AND s.status='compareceu' AND e."versaoSessao"=s.versao
      AND NEW.condicoes->>'pacienteId'=s."pacienteId"::text
      AND NEW.condicoes->>'servicoId'=s."servicoId"::text
      AND NEW.condicoes->>'profissionalId'=s."profissionalId"::text
      AND (NEW.condicoes->>'versaoSessao')::int=s.versao) THEN RAISE EXCEPTION 'Evento fora do escopo ou revisao atual'; END IF;
    IF NEW.versao <> COALESCE((SELECT max(versao) FROM "ConfiguracaoAutomacaoAvulsa" WHERE "clinicaId"=NEW."clinicaId" AND "eventoId"=NEW."eventoId"),0)+1 THEN RAISE EXCEPTION 'Revisao divergente'; END IF;
  ELSE
    SELECT * INTO STRICT c FROM "ConfiguracaoAutomacaoAvulsa" WHERE id=NEW."configuracaoId" AND "clinicaId"=NEW."clinicaId";
    IF EXISTS(SELECT 1 FROM "ConfiguracaoAutomacaoAvulsa" WHERE "clinicaId"=c."clinicaId" AND "eventoId"=c."eventoId" AND versao>c.versao) THEN RAISE EXCEPTION 'Revisao substituida'; END IF;
    IF NOT EXISTS(SELECT 1 FROM "PoliticaFaturamentoClinica" WHERE "clinicaId"=NEW."clinicaId")
      OR EXISTS(SELECT 1 FROM itens_financeiros_sem_origem(NEW."clinicaId"))
      OR EXISTS(SELECT 1 FROM "Cobranca" b WHERE b."clinicaId"=NEW."clinicaId" AND NOT EXISTS(SELECT 1 FROM "ItemCobranca" i WHERE i."cobrancaId"=b.id))
      OR conflito_mensal_cobertura_global(NEW."clinicaId") THEN RAISE EXCEPTION 'Legado ou politica global pendente'; END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "ConfiguracaoAutomacaoAvulsa_preservar" BEFORE INSERT OR UPDATE OR DELETE ON "ConfiguracaoAutomacaoAvulsa" FOR EACH ROW EXECUTE FUNCTION proteger_automacao_avulsas();
CREATE TRIGGER "AtivacaoAutomacaoAvulsa_preservar" BEFORE INSERT OR UPDATE OR DELETE ON "AtivacaoAutomacaoAvulsa" FOR EACH ROW EXECUTE FUNCTION proteger_automacao_avulsas();
CREATE TRIGGER "ConfiguracaoAutomacaoAvulsa_sem_truncate" BEFORE TRUNCATE ON "ConfiguracaoAutomacaoAvulsa" FOR EACH STATEMENT EXECUTE FUNCTION impedir_mutacao_trilha();
CREATE TRIGGER "AtivacaoAutomacaoAvulsa_sem_truncate" BEFORE TRUNCATE ON "AtivacaoAutomacaoAvulsa" FOR EACH STATEMENT EXECUTE FUNCTION impedir_mutacao_trilha();
-- Trilha operacional separada de prontuários: somente identificadores e ação técnica.
CREATE TABLE "EventoAutomacaoAvulsa" (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 "clinicaId" uuid NOT NULL REFERENCES "Clinica"(id) ON DELETE RESTRICT,
 "atorId" uuid NOT NULL REFERENCES "Usuario"(id) ON DELETE RESTRICT,
 "registroId" uuid NOT NULL,
 "correlacaoId" uuid NOT NULL,
 acao varchar(16) NOT NULL CHECK (acao IN ('criar','aplicar')),
 "emissaoTx" bigint NOT NULL DEFAULT txid_current(),
 "ocorridoEm" timestamptz(3) NOT NULL DEFAULT clock_timestamp(),
 CONSTRAINT "EventoAutomacaoAvulsa_registro_acao" UNIQUE ("registroId",acao)
);
CREATE INDEX "EventoAutomacaoAvulsa_consulta" ON "EventoAutomacaoAvulsa"("clinicaId","ocorridoEm",id);
CREATE FUNCTION proteger_evento_automacao_avulsa() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE origem_ok boolean;
BEGIN
 IF TG_OP <> 'INSERT' THEN RAISE EXCEPTION 'Auditoria operacional imutavel'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('recebiveis:'||NEW."clinicaId"::text,0));
 IF NEW."emissaoTx" <> txid_current() OR NOT admin_correcao_avulsa(NEW."atorId",NEW."clinicaId") THEN
   RAISE EXCEPTION 'Auditoria exige admin atual na transacao';
 END IF;
 IF NEW.acao='criar' THEN
   SELECT EXISTS (SELECT 1 FROM "ConfiguracaoAutomacaoAvulsa" c WHERE c.id=NEW."registroId"
     AND c."clinicaId"=NEW."clinicaId" AND c."autorId"=NEW."atorId" AND c."chavePedido"=NEW."correlacaoId"
     AND c.xmin::text=(txid_current()%4294967296)::text) INTO origem_ok;
 ELSE
   SELECT EXISTS (SELECT 1 FROM "AtivacaoAutomacaoAvulsa" a WHERE a.id=NEW."registroId"
     AND a."clinicaId"=NEW."clinicaId" AND a."autorId"=NEW."atorId" AND a."chavePedido"=NEW."correlacaoId"
     AND a.xmin::text=(txid_current()%4294967296)::text) INTO origem_ok;
 END IF;
 IF NOT origem_ok THEN RAISE EXCEPTION 'Auditoria sem origem transacional compativel'; END IF;
 NEW."ocorridoEm" := clock_timestamp();
 RETURN NEW;
END $$;
CREATE TRIGGER "EventoAutomacaoAvulsa_proteger" BEFORE INSERT OR UPDATE OR DELETE ON "EventoAutomacaoAvulsa"
 FOR EACH ROW EXECUTE FUNCTION proteger_evento_automacao_avulsa();
CREATE TRIGGER "EventoAutomacaoAvulsa_sem_truncate" BEFORE TRUNCATE ON "EventoAutomacaoAvulsa"
 FOR EACH STATEMENT EXECUTE FUNCTION impedir_mutacao_trilha();
CREATE FUNCTION auditar_automacao_avulsas() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT admin_correcao_avulsa(NEW."autorId",NEW."clinicaId") THEN RAISE EXCEPTION 'Admin revogado'; END IF;
  IF NOT EXISTS(SELECT 1 FROM "EventoAutomacaoAvulsa" e WHERE e.acao=CASE WHEN TG_TABLE_NAME='ConfiguracaoAutomacaoAvulsa' THEN 'criar' ELSE 'aplicar' END
    AND e."registroId"=NEW.id AND e."clinicaId"=NEW."clinicaId" AND e."atorId"=NEW."autorId"
    AND e."correlacaoId"=NEW."chavePedido" AND e."emissaoTx"=txid_current() AND e.xmin::text=(txid_current()%4294967296)::text)
  THEN RAISE EXCEPTION 'Automacao exige auditoria nova na transacao'; END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER "ConfiguracaoAutomacaoAvulsa_auditoria" AFTER INSERT ON "ConfiguracaoAutomacaoAvulsa" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION auditar_automacao_avulsas();
CREATE CONSTRAINT TRIGGER "AtivacaoAutomacaoAvulsa_auditoria" AFTER INSERT ON "AtivacaoAutomacaoAvulsa" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION auditar_automacao_avulsas();

REVOKE ALL ON "ConfiguracaoAutomacaoAvulsa","AtivacaoAutomacaoAvulsa","EventoAutomacaoAvulsa" FROM PUBLIC;
