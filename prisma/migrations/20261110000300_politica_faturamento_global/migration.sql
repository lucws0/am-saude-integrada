BEGIN;
LOCK TABLE "Cobranca","ItemCobranca","OrigemFaturamentoSessao","ContratoMensalidade","MovimentoPacote" IN SHARE ROW EXCLUSIVE MODE;
CREATE TABLE "PoliticaFaturamentoClinica" (
 "clinicaId" uuid PRIMARY KEY REFERENCES "Clinica"(id), "autorizadorId" uuid NOT NULL REFERENCES "Usuario"(id),
 "chavePedido" uuid NOT NULL, "pedidoHash" char(64) NOT NULL CHECK("pedidoHash" ~ '^[a-f0-9]{64}$'),
 "referenciaConferencia" varchar(80) NOT NULL CHECK(length("referenciaConferencia") BETWEEN 3 AND 80 AND "referenciaConferencia" ~ '^[A-Za-z0-9][A-Za-z0-9._:/-]*$'),
 "confirmarVinculoObrigatorio" boolean NOT NULL CHECK("confirmarVinculoObrigatorio"), "criadoEm" timestamptz(3) NOT NULL DEFAULT clock_timestamp(),
 CONSTRAINT "PoliticaFaturamentoClinica_pedido_key" UNIQUE("autorizadorId","chavePedido")
);
CREATE FUNCTION itens_financeiros_sem_origem(cid uuid) RETURNS TABLE(id uuid,"cobrancaId" uuid) LANGUAGE sql STABLE AS $$
 SELECT i.id,i."cobrancaId" FROM "ItemCobranca" i JOIN "Cobranca" c ON c.id=i."cobrancaId" WHERE c."clinicaId"=cid
 AND i."competenciaMensalidadeId" IS NULL
 AND NOT EXISTS(SELECT 1 FROM "Pacote" p WHERE p."itemCobrancaId"=i.id AND p."clinicaId"=cid)
 AND NOT EXISTS(SELECT 1 FROM "OrigemFaturamentoSessao" o WHERE o.tipo='avulsa' AND o."itemCobrancaId"=i.id AND o."cobrancaId"=c.id AND o."clinicaId"=cid);
$$;
CREATE FUNCTION conflito_mensal_cobertura_global(cid uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
 SELECT EXISTS(SELECT 1 FROM "ContratoMensalidade" c JOIN "Sessao" s ON s."clinicaId"=c."clinicaId" AND (s."pacienteId",s."servicoId",s."profissionalId")=(c."pacienteId",c."servicoId",c."profissionalId")
 JOIN "Clinica" cl ON cl.id=c."clinicaId" LEFT JOIN "EncerramentoMensalidade" f ON f."contratoId"=c.id
 WHERE c."clinicaId"=cid AND c."iniciaEm"<=(s.inicio AT TIME ZONE cl."fusoHorario")::date AND (LEAST(c."terminaEm",f."encerraEm") IS NULL OR LEAST(c."terminaEm",f."encerraEm")>=(s.inicio AT TIME ZONE cl."fusoHorario")::date)
 AND (EXISTS(SELECT 1 FROM "OrigemFaturamentoSessao" o WHERE o."sessaoId"=s.id AND o."clinicaId"=cid AND o.tipo='avulsa' AND NOT EXISTS(SELECT 1 FROM "CancelamentoCobranca" x WHERE x."cobrancaId"=o."cobrancaId"))
 OR EXISTS(SELECT 1 FROM (SELECT DISTINCT ON ("pacoteId") tipo FROM "MovimentoPacote" WHERE "sessaoId"=s.id AND "clinicaId"=cid ORDER BY "pacoteId",sequencia DESC) m WHERE m.tipo IN ('reserva','consumo'))));
$$;
CREATE FUNCTION validar_ativacao_faturamento_global(p "PoliticaFaturamentoClinica") RETURNS void LANGUAGE plpgsql AS $$
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('recebiveis:'||p."clinicaId"::text,0));
 IF NOT admin_correcao_avulsa(p."autorizadorId",p."clinicaId") THEN RAISE EXCEPTION 'Politica global exige admin ativo'; END IF;
 IF EXISTS(SELECT 1 FROM itens_financeiros_sem_origem(p."clinicaId")) OR EXISTS(SELECT 1 FROM "Cobranca" c WHERE c."clinicaId"=p."clinicaId" AND NOT EXISTS(SELECT 1 FROM "ItemCobranca" i WHERE i."cobrancaId"=c.id)) THEN RAISE EXCEPTION 'Ativacao global exige conciliacao de todos os itens financeiros legados'; END IF;
 IF conflito_mensal_cobertura_global(p."clinicaId") THEN RAISE EXCEPTION 'Ativacao global exige resolver coberturas conflitantes'; END IF;
END $$;
CREATE FUNCTION proteger_politica_faturamento() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'Politica global ativada imutavel'; END IF;
 PERFORM validar_ativacao_faturamento_global(NEW);
 RETURN NEW;
END $$;
CREATE TRIGGER "PoliticaFaturamentoClinica_preservar" BEFORE INSERT OR UPDATE OR DELETE ON "PoliticaFaturamentoClinica" FOR EACH ROW EXECUTE FUNCTION proteger_politica_faturamento();
CREATE FUNCTION auditar_politica_faturamento() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 PERFORM validar_ativacao_faturamento_global(NEW);
 IF NOT EXISTS(SELECT 1 FROM "EventoFinanceiro" e WHERE e.recurso='politica_faturamento' AND e.acao='aplicar' AND e."registroId"=NEW."clinicaId" AND e."clinicaId"=NEW."clinicaId" AND e."atorId"=NEW."autorizadorId" AND e."correlacaoId"=NEW."chavePedido" AND e.xmin::text=(txid_current()%4294967296)::text) THEN RAISE EXCEPTION 'Politica global exige auditoria nova na transacao'; END IF;
 RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER "PoliticaFaturamentoClinica_auditoria" AFTER INSERT ON "PoliticaFaturamentoClinica" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION auditar_politica_faturamento();
CREATE FUNCTION conferir_cobranca_identificada_global() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE cid uuid; cob uuid;
BEGIN
 IF TG_TABLE_NAME='Cobranca' THEN cid:=NEW."clinicaId";cob:=NEW.id;
 ELSE cob:=NEW."cobrancaId";SELECT "clinicaId" INTO cid FROM "Cobranca" WHERE id=cob; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('recebiveis:'||cid::text,0));
 IF EXISTS(SELECT 1 FROM "PoliticaFaturamentoClinica" WHERE "clinicaId"=cid) AND (NOT EXISTS(SELECT 1 FROM "ItemCobranca" WHERE "cobrancaId"=cob) OR EXISTS(SELECT 1 FROM itens_financeiros_sem_origem(cid) x WHERE x."cobrancaId"=cob)) THEN RAISE EXCEPTION 'Protecao global exige origem identificada para cada item da cobranca'; END IF;
 RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER "Cobranca_identificacao_global" AFTER INSERT ON "Cobranca" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION conferir_cobranca_identificada_global();
CREATE CONSTRAINT TRIGGER "ItemCobranca_identificacao_global" AFTER INSERT ON "ItemCobranca" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION conferir_cobranca_identificada_global();
CREATE FUNCTION conferir_cobertura_unica_global() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('recebiveis:'||NEW."clinicaId"::text,0));
 IF EXISTS(SELECT 1 FROM "PoliticaFaturamentoClinica" WHERE "clinicaId"=NEW."clinicaId") AND conflito_mensal_cobertura_global(NEW."clinicaId") THEN RAISE EXCEPTION 'Protecao global exige cobertura financeira sem sobreposicao'; END IF;
 RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER "ContratoMensalidade_cobertura_global" AFTER INSERT ON "ContratoMensalidade" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION conferir_cobertura_unica_global();
CREATE CONSTRAINT TRIGGER "MovimentoPacote_cobertura_global" AFTER INSERT ON "MovimentoPacote" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION conferir_cobertura_unica_global();
CREATE CONSTRAINT TRIGGER "OrigemFaturamentoSessao_cobertura_global" AFTER INSERT ON "OrigemFaturamentoSessao" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION conferir_cobertura_unica_global();
ALTER TABLE "EventoFinanceiro" DROP CONSTRAINT "EventoFinanceiro_recurso_check";
ALTER TABLE "EventoFinanceiro" ADD CONSTRAINT "EventoFinanceiro_recurso_check" CHECK(recurso IN ('regra_preco','snapshot_preco','cobranca','pagamento','estorno_pagamento','pacote','mensalidade','competencia_mensalidade','origem_sessao','ajuste_origem_mensal','compensacao_mensal','ajuste_origem_avulsa','compensacao_avulsa','aprovar_cancel_avulsa','cancelamento_avulsa','aprov_cancel_recebida','cancel_avulsa_recebida','processamento_sessao','politica_faturamento'));
REVOKE ALL ON "PoliticaFaturamentoClinica" FROM PUBLIC;
COMMIT;
