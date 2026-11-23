-- Integração central 13/11/2026: sem ativação operacional ou efeito monetário.
-- Proposta para main: 20261113000200. Não aplicada por este agente.
CREATE TABLE "PropostaEstornoCompartilhado" (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 "clinicaId" uuid NOT NULL REFERENCES "Clinica"(id),
 "pagamentoId" uuid NOT NULL REFERENCES "Pagamento"(id),
 "autorId" uuid NOT NULL REFERENCES "Usuario"(id),
 "chavePedido" uuid NOT NULL, "pedidoHash" char(64) NOT NULL CHECK ("pedidoHash" ~ '^[a-f0-9]{64}$'),
 versao integer NOT NULL, estado varchar(16) NOT NULL,
 "fonteHash" char(64) NOT NULL CHECK ("fonteHash" ~ '^[a-f0-9]{64}$'), pedido jsonb NOT NULL, plano jsonb NOT NULL,
 "anteriorId" uuid UNIQUE REFERENCES "PropostaEstornoCompartilhado"(id),
 "criadoEm" timestamptz(3) NOT NULL DEFAULT clock_timestamp(),
 UNIQUE("clinicaId","autorId","chavePedido"),
 CHECK ((versao=1 AND estado='solicitado' AND "anteriorId" IS NULL) OR (versao=2 AND estado='aprovado' AND "anteriorId" IS NOT NULL)),
 CHECK ((jsonb_typeof(pedido)='object' AND jsonb_typeof(plano)='object' AND plano ? 'efeitoMonetario' AND plano->'efeitoMonetario' = 'false'::jsonb AND plano ? 'totalCentavos' AND (plano->>'totalCentavos')::bigint > 0) IS TRUE)
);
CREATE INDEX "PropostaEstornoCompartilhado_consulta" ON "PropostaEstornoCompartilhado"("clinicaId","pagamentoId","criadoEm",id);
CREATE FUNCTION proteger_proposta_estorno_compartilhado() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE anterior "PropostaEstornoCompartilhado";
BEGIN
 IF TG_OP <> 'INSERT' THEN RAISE EXCEPTION 'Proposta imutável' USING ERRCODE='23514'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('recebiveis:' || NEW."clinicaId"::text,0));
 IF NOT EXISTS(SELECT 1 FROM "Pagamento" WHERE id=NEW."pagamentoId" AND "clinicaId"=NEW."clinicaId")
 OR NOT EXISTS(SELECT 1 FROM "Usuario" WHERE id=NEW."autorId" AND "clinicaId"=NEW."clinicaId" AND ativo AND "desativadoEm" IS NULL)
 OR NOT EXISTS(SELECT 1 FROM "Clinica" WHERE id=NEW."clinicaId" AND ativa)
 OR NOT EXISTS(SELECT 1 FROM "UsuarioPerfil" u JOIN "Perfil" p ON p.id=u."perfilId" WHERE u."usuarioId"=NEW."autorId" AND (p.codigo='admin' OR (NEW.versao=1 AND p.codigo='financeiro')))
 THEN RAISE EXCEPTION 'Acesso negado' USING ERRCODE='23514'; END IF;
 IF EXISTS(SELECT 1 FROM "EstornoPagamento" WHERE "pagamentoId"=NEW."pagamentoId")
 OR (SELECT count(*) FROM "AlocacaoPagamento" WHERE "pagamentoId"=NEW."pagamentoId")<2
 OR (SELECT sum("valorCentavos") FROM "AlocacaoPagamento" WHERE "pagamentoId"=NEW."pagamentoId") IS DISTINCT FROM (SELECT "valorCentavos"::bigint FROM "Pagamento" WHERE id=NEW."pagamentoId")
 OR NEW.plano->>'fonteHash' IS DISTINCT FROM NEW."fonteHash"::text
 OR NEW.plano->>'estado' IS DISTINCT FROM 'solicitado'
 OR NEW.plano->>'formato' IS DISTINCT FROM '1'
 OR jsonb_typeof(NEW.plano->'itens') IS DISTINCT FROM 'array'
 OR jsonb_array_length(NEW.plano->'itens')=0
 THEN RAISE EXCEPTION 'Fonte ou plano incompatível' USING ERRCODE='23514'; END IF;
 IF (SELECT sum((i->>'valorCentavos')::bigint) FROM jsonb_array_elements(NEW.plano->'itens') i) IS DISTINCT FROM (NEW.plano->>'totalCentavos')::bigint
 OR (SELECT count(*) FROM jsonb_array_elements(NEW.plano->'itens')) <> (SELECT count(DISTINCT i->>'alocacaoId') FROM jsonb_array_elements(NEW.plano->'itens') i)
 OR EXISTS(SELECT 1 FROM jsonb_array_elements(NEW.plano->'itens') i WHERE NOT EXISTS (
  SELECT 1 FROM "AlocacaoPagamento" a JOIN "Cobranca" c ON c.id=a."cobrancaId"
  WHERE a.id=(i->>'alocacaoId')::uuid AND a."pagamentoId"=NEW."pagamentoId" AND c."clinicaId"=NEW."clinicaId"
  AND c.id=(i->>'cobrancaId')::uuid AND (i->>'valorCentavos')::bigint BETWEEN 1 AND a."valorCentavos"
  AND (i->>'limiteLiquidoCentavos')::bigint=a."valorCentavos"
 )) THEN RAISE EXCEPTION 'Limite ou soma por alocação inválidos' USING ERRCODE='23514'; END IF;
 IF NEW.versao=2 THEN
  SELECT * INTO anterior FROM "PropostaEstornoCompartilhado" WHERE id=NEW."anteriorId";
  IF anterior.id IS NULL OR anterior.versao<>1 OR anterior."clinicaId"<>NEW."clinicaId" OR anterior."pagamentoId"<>NEW."pagamentoId" OR anterior."fonteHash"<>NEW."fonteHash" OR anterior.pedido<>NEW.pedido OR anterior.plano<>NEW.plano THEN
   RAISE EXCEPTION 'Antecessor incompatível' USING ERRCODE='23514';
  END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER "PropostaEstornoCompartilhado_proteger" BEFORE INSERT OR UPDATE OR DELETE ON "PropostaEstornoCompartilhado" FOR EACH ROW EXECUTE FUNCTION proteger_proposta_estorno_compartilhado();
CREATE TABLE "EventoPropostaEstornoCompartilhado" (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 "clinicaId" uuid NOT NULL REFERENCES "Clinica"(id),
 "atorId" uuid NOT NULL REFERENCES "Usuario"(id),
 "registroId" uuid NOT NULL UNIQUE REFERENCES "PropostaEstornoCompartilhado"(id),
 "correlacaoId" uuid NOT NULL,
 "ocorridoEm" timestamptz(3) NOT NULL DEFAULT clock_timestamp()
);
CREATE FUNCTION validar_evento_proposta_estorno_compartilhado() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM "PropostaEstornoCompartilhado" p WHERE p.id=NEW."registroId" AND p."clinicaId"=NEW."clinicaId" AND p."autorId"=NEW."atorId" AND p."chavePedido"=NEW."correlacaoId" AND p.xmin::text=(txid_current()%4294967296)::text) THEN
  RAISE EXCEPTION 'Auditoria incompatível' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER "EventoPropostaEstornoCompartilhado_validar" BEFORE INSERT ON "EventoPropostaEstornoCompartilhado" FOR EACH ROW EXECUTE FUNCTION validar_evento_proposta_estorno_compartilhado();
CREATE TRIGGER "EventoPropostaEstornoCompartilhado_imutavel" BEFORE UPDATE OR DELETE ON "EventoPropostaEstornoCompartilhado" FOR EACH STATEMENT EXECUTE FUNCTION impedir_mutacao_trilha();
CREATE TRIGGER "EventoPropostaEstornoCompartilhado_sem_truncate" BEFORE TRUNCATE ON "EventoPropostaEstornoCompartilhado" FOR EACH STATEMENT EXECUTE FUNCTION impedir_mutacao_trilha();
CREATE FUNCTION auditar_proposta_estorno_compartilhado() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM "EventoPropostaEstornoCompartilhado" WHERE "clinicaId"=NEW."clinicaId" AND "atorId"=NEW."autorId" AND "registroId"=NEW.id AND "correlacaoId"=NEW."chavePedido" AND xmin::text=(txid_current()%4294967296)::text) THEN
  RAISE EXCEPTION 'Auditoria obrigatória' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $$;
CREATE CONSTRAINT TRIGGER "PropostaEstornoCompartilhado_auditar" AFTER INSERT ON "PropostaEstornoCompartilhado" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION auditar_proposta_estorno_compartilhado();

CREATE TRIGGER "PropostaEstornoCompartilhado_sem_truncate" BEFORE TRUNCATE ON "PropostaEstornoCompartilhado" FOR EACH STATEMENT EXECUTE FUNCTION impedir_mutacao_trilha();

REVOKE ALL ON "PropostaEstornoCompartilhado","EventoPropostaEstornoCompartilhado" FROM PUBLIC;
