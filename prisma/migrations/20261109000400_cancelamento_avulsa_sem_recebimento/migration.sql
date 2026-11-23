BEGIN;
LOCK TABLE "Sessao","OrigemFaturamentoSessao","CancelamentoCobranca","AlocacaoPagamento" IN SHARE ROW EXCLUSIVE MODE;
CREATE TABLE "AprovacaoCancelamentoAvulsa" (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 "clinicaId" uuid NOT NULL REFERENCES "Clinica"(id), "sessaoId" uuid NOT NULL REFERENCES "OrigemFaturamentoSessao"("sessaoId"),
 "cobrancaId" uuid NOT NULL REFERENCES "Cobranca"(id), "compensacaoId" uuid NOT NULL REFERENCES "CompensacaoOrigemAvulsa"(id),
 "autorizadorId" uuid NOT NULL REFERENCES "Usuario"(id), "chavePedido" uuid NOT NULL,
 "pedidoHash" char(64) NOT NULL CHECK("pedidoHash" ~ '^[a-f0-9]{64}$'), "anteriorId" uuid UNIQUE REFERENCES "AprovacaoCancelamentoAvulsa"(id),
 "versaoSessao" integer NOT NULL CHECK("versaoSessao" BETWEEN 3 AND 2147483646), estado varchar(12) NOT NULL CHECK(estado IN ('faltou','cancelado')),
 "valorConferidoCentavos" integer NOT NULL CHECK("valorConferidoCentavos" BETWEEN 0 AND 999999999),
 motivo varchar(24) NOT NULL CHECK(motivo IN ('erro_emissao','solicitacao_paciente','desistencia')),
 "confirmarCancelamento" boolean NOT NULL CHECK("confirmarCancelamento"), "criadoEm" timestamptz(3) NOT NULL DEFAULT clock_timestamp(),
 CONSTRAINT "AprovacaoCancelamentoAvulsa_pedido_key" UNIQUE("clinicaId","autorizadorId","chavePedido")
);
CREATE UNIQUE INDEX "AprovacaoCancelamentoAvulsa_raiz_idx" ON "AprovacaoCancelamentoAvulsa"("sessaoId","versaoSessao") WHERE "anteriorId" IS NULL;
CREATE INDEX "AprovacaoCancelamentoAvulsa_sessaoId_versaoSessao_idx" ON "AprovacaoCancelamentoAvulsa"("sessaoId","versaoSessao");
CREATE TABLE "CancelamentoOrigemAvulsa" (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), "clinicaId" uuid NOT NULL REFERENCES "Clinica"(id),
 "sessaoId" uuid NOT NULL REFERENCES "OrigemFaturamentoSessao"("sessaoId"), "cobrancaId" uuid NOT NULL UNIQUE REFERENCES "Cobranca"(id),
 "aprovacaoId" uuid NOT NULL UNIQUE REFERENCES "AprovacaoCancelamentoAvulsa"(id), "cancelamentoCobrancaId" uuid NOT NULL UNIQUE REFERENCES "CancelamentoCobranca"(id),
 "executorId" uuid NOT NULL REFERENCES "Usuario"(id), "chavePedido" uuid NOT NULL,
 "pedidoHash" char(64) NOT NULL CHECK("pedidoHash" ~ '^[a-f0-9]{64}$'), "versaoSessao" integer NOT NULL CHECK("versaoSessao" BETWEEN 3 AND 2147483646),
 "criadoEm" timestamptz(3) NOT NULL DEFAULT clock_timestamp(),
 UNIQUE("clinicaId","executorId","chavePedido")
);
CREATE INDEX "CancelamentoOrigemAvulsa_clinicaId_sessaoId_idx" ON "CancelamentoOrigemAvulsa"("clinicaId","sessaoId");
CREATE FUNCTION validar_aprovacao_cancelamento_avulsa(a "AprovacaoCancelamentoAvulsa",permitido uuid DEFAULT NULL) RETURNS void LANGUAGE plpgsql AS $$
DECLARE s "Sessao"; o "OrigemFaturamentoSessao"; c "Cobranca"; p "CompensacaoOrigemAvulsa";
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('recebiveis:'||a."clinicaId"::text,0));
 SELECT * INTO s FROM "Sessao" WHERE id=a."sessaoId" FOR SHARE;
 SELECT * INTO o FROM "OrigemFaturamentoSessao" WHERE "sessaoId"=s.id;
 SELECT * INTO c FROM "Cobranca" WHERE id=o."cobrancaId";
 SELECT * INTO p FROM "CompensacaoOrigemAvulsa" WHERE id=a."compensacaoId";
 IF s.id IS NULL OR c.id IS NULL OR p.id IS NULL OR o.tipo IS DISTINCT FROM 'avulsa'
  OR NOT admin_correcao_avulsa(a."autorizadorId",a."clinicaId")
  OR (s."clinicaId",o."clinicaId",c."clinicaId",p."clinicaId") IS DISTINCT FROM (a."clinicaId",a."clinicaId",a."clinicaId",a."clinicaId")
  OR (p."sessaoId",c.id) IS DISTINCT FROM (s.id,a."cobrancaId")
  OR s.status NOT IN ('faltou','cancelado') OR s.status<>a.estado OR s.versao<>a."versaoSessao" OR p."versaoSessao"<>s.versao
  OR p.efeito NOT IN ('retirar_cobertura','manter_sem_cobertura') OR a."valorConferidoCentavos"<>c."liquidoCentavos"
 THEN RAISE EXCEPTION 'Aprovacao de cancelamento avulso diverge da sessao, cobertura ou valor'; END IF;
 IF EXISTS(SELECT 1 FROM "AlocacaoPagamento" WHERE "cobrancaId"=c.id) THEN RAISE EXCEPTION 'Cancelamento avulso exige cobranca sem historico de recebimento'; END IF;
 IF EXISTS(SELECT 1 FROM "CancelamentoCobranca" WHERE "cobrancaId"=c.id AND (permitido IS NULL OR id<>permitido)) THEN RAISE EXCEPTION 'Cobranca avulsa ja cancelada'; END IF;
END $$;
CREATE FUNCTION proteger_aprovacao_cancelamento_avulsa() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE pai "AprovacaoCancelamentoAvulsa";
BEGIN
 IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'Aprovacao de cancelamento avulso imutavel'; END IF;
 PERFORM validar_aprovacao_cancelamento_avulsa(NEW);
 IF NEW."anteriorId" IS NOT NULL THEN
  SELECT * INTO pai FROM "AprovacaoCancelamentoAvulsa" WHERE id=NEW."anteriorId";
  IF pai.id IS NULL OR (pai."sessaoId",pai."clinicaId",pai."versaoSessao",pai."cobrancaId",pai."compensacaoId") IS DISTINCT FROM (NEW."sessaoId",NEW."clinicaId",NEW."versaoSessao",NEW."cobrancaId",NEW."compensacaoId")
   OR EXISTS(SELECT 1 FROM "AprovacaoCancelamentoAvulsa" WHERE "anteriorId"=pai.id)
   OR EXISTS(SELECT 1 FROM "CancelamentoOrigemAvulsa" WHERE "aprovacaoId"=pai.id)
  THEN RAISE EXCEPTION 'Sucessora de cancelamento avulso invalida'; END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER "AprovacaoCancelamentoAvulsa_preservar" BEFORE INSERT OR UPDATE OR DELETE ON "AprovacaoCancelamentoAvulsa" FOR EACH ROW EXECUTE FUNCTION proteger_aprovacao_cancelamento_avulsa();
CREATE FUNCTION conferir_cancelamento_avulsa_autorizado() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE a "AprovacaoCancelamentoAvulsa";
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('recebiveis:'||NEW."clinicaId"::text,0));
 IF NOT EXISTS(SELECT 1 FROM "OrigemFaturamentoSessao" WHERE "cobrancaId"=NEW."cobrancaId" AND tipo='avulsa') THEN RETURN NEW; END IF;
 SELECT p.* INTO a FROM "AprovacaoCancelamentoAvulsa" p JOIN "Sessao" s ON s.id=p."sessaoId"
  WHERE p."cobrancaId"=NEW."cobrancaId" AND p."clinicaId"=NEW."clinicaId" AND p."versaoSessao"=s.versao
  AND NOT EXISTS(SELECT 1 FROM "AprovacaoCancelamentoAvulsa" n WHERE n."anteriorId"=p.id)
  AND NOT EXISTS(SELECT 1 FROM "CancelamentoOrigemAvulsa" r WHERE r."aprovacaoId"=p.id);
 IF a.id IS NULL OR a.motivo<>NEW.motivo OR NOT admin_correcao_avulsa(NEW."autorId",NEW."clinicaId") THEN RAISE EXCEPTION 'Cobranca avulsa vinculada exige compensacao e aprovacao monetaria'; END IF;
 PERFORM validar_aprovacao_cancelamento_avulsa(a);
 RETURN NEW;
END $$;
DROP TRIGGER "CancelamentoCobranca_origem_avulsa" ON "CancelamentoCobranca";
CREATE TRIGGER "CancelamentoCobranca_origem_avulsa" BEFORE INSERT ON "CancelamentoCobranca" FOR EACH ROW EXECUTE FUNCTION conferir_cancelamento_avulsa_autorizado();
CREATE FUNCTION proteger_cancelamento_origem_avulsa() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE a "AprovacaoCancelamentoAvulsa"; c "CancelamentoCobranca";
BEGIN
 IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'Cancelamento de origem avulsa imutavel'; END IF;
 SELECT * INTO a FROM "AprovacaoCancelamentoAvulsa" WHERE id=NEW."aprovacaoId";
 SELECT * INTO c FROM "CancelamentoCobranca" WHERE id=NEW."cancelamentoCobrancaId";
 IF a.id IS NULL OR c.id IS NULL OR NOT admin_correcao_avulsa(NEW."executorId",NEW."clinicaId")
  OR (a."clinicaId",c."clinicaId",a."sessaoId",a."cobrancaId",c."cobrancaId",c."autorId",c."chavePedido",c."pedidoHash",c.motivo,a."versaoSessao") IS DISTINCT FROM
     (NEW."clinicaId",NEW."clinicaId",NEW."sessaoId",NEW."cobrancaId",NEW."cobrancaId",NEW."executorId",NEW."chavePedido",NEW."pedidoHash",a.motivo,NEW."versaoSessao")
  OR EXISTS(SELECT 1 FROM "AprovacaoCancelamentoAvulsa" WHERE "anteriorId"=a.id)
  OR NOT EXISTS(SELECT 1 FROM "CancelamentoCobranca" x WHERE x.id=c.id AND x.xmin::text=(txid_current()%4294967296)::text)
 THEN RAISE EXCEPTION 'Cancelamento avulso diverge da aprovacao ou registro financeiro novo'; END IF;
 PERFORM validar_aprovacao_cancelamento_avulsa(a,c.id);
 RETURN NEW;
END $$;
CREATE TRIGGER "CancelamentoOrigemAvulsa_preservar" BEFORE INSERT OR UPDATE OR DELETE ON "CancelamentoOrigemAvulsa" FOR EACH ROW EXECUTE FUNCTION proteger_cancelamento_origem_avulsa();
CREATE FUNCTION conferir_auditoria_cancelamento_avulsa() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE recurso_auditoria text; autor uuid; permitido uuid; c "CancelamentoCobranca";
BEGIN
 IF TG_TABLE_NAME='AprovacaoCancelamentoAvulsa' THEN
  recurso_auditoria:='aprovar_cancel_avulsa';autor:=NEW."autorizadorId";
  SELECT "cancelamentoCobrancaId" INTO permitido FROM "CancelamentoOrigemAvulsa" WHERE "aprovacaoId"=NEW.id;
  PERFORM validar_aprovacao_cancelamento_avulsa(NEW,permitido);
 ELSE
  recurso_auditoria:='cancelamento_avulsa';autor:=NEW."executorId";
  IF NOT admin_correcao_avulsa(autor,NEW."clinicaId") THEN RAISE EXCEPTION 'Cancelamento avulso exige admin ativo no fechamento'; END IF;
  PERFORM validar_aprovacao_cancelamento_avulsa((SELECT a FROM "AprovacaoCancelamentoAvulsa" a WHERE a.id=NEW."aprovacaoId"),NEW."cancelamentoCobrancaId");
  SELECT * INTO c FROM "CancelamentoCobranca" WHERE id=NEW."cancelamentoCobrancaId";
  IF NOT EXISTS(SELECT 1 FROM "EventoFinanceiro" e WHERE e.recurso='cobranca' AND e.acao='cancelar' AND e."registroId"=NEW."cobrancaId" AND e."atorId"=autor AND e."clinicaId"=NEW."clinicaId" AND e."correlacaoId"=NEW."chavePedido" AND e.xmin::text=(txid_current()%4294967296)::text) THEN RAISE EXCEPTION 'Cancelamento avulso exige auditoria financeira nova'; END IF;
 END IF;
 IF NOT EXISTS(SELECT 1 FROM "EventoFinanceiro" e WHERE e.recurso=recurso_auditoria AND e.acao='aplicar' AND e."registroId"=NEW.id AND e."atorId"=autor AND e."clinicaId"=NEW."clinicaId" AND e."correlacaoId"=NEW."chavePedido" AND e.xmin::text=(txid_current()%4294967296)::text) THEN RAISE EXCEPTION 'Cancelamento avulso exige auditoria na mesma transacao'; END IF;
 RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER "AprovacaoCancelamentoAvulsa_auditoria" AFTER INSERT ON "AprovacaoCancelamentoAvulsa" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION conferir_auditoria_cancelamento_avulsa();
CREATE CONSTRAINT TRIGGER "CancelamentoOrigemAvulsa_auditoria" AFTER INSERT ON "CancelamentoOrigemAvulsa" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION conferir_auditoria_cancelamento_avulsa();
CREATE FUNCTION conferir_vinculo_cancelamento_avulsa() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF EXISTS(SELECT 1 FROM "OrigemFaturamentoSessao" WHERE tipo='avulsa' AND "cobrancaId"=NEW."cobrancaId") AND NOT EXISTS(SELECT 1 FROM "CancelamentoOrigemAvulsa" r WHERE r."cancelamentoCobrancaId"=NEW.id AND r."cobrancaId"=NEW."cobrancaId" AND r."executorId"=NEW."autorId" AND r."clinicaId"=NEW."clinicaId" AND r."chavePedido"=NEW."chavePedido") THEN RAISE EXCEPTION 'Cancelamento avulso exige compensacao monetaria atomica'; END IF;
 RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER "CancelamentoCobranca_compensacao_avulsa" AFTER INSERT ON "CancelamentoCobranca" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION conferir_vinculo_cancelamento_avulsa();
-- Aprovação antiga de manter cobrança não permite restabelecer presença após remissão da dívida.
CREATE FUNCTION bloquear_cobertura_avulsa_cancelada() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE sid uuid;
BEGIN
 IF TG_TABLE_NAME='Sessao' THEN
  IF (NEW.status,NEW.versao) IS NOT DISTINCT FROM (OLD.status,OLD.versao) THEN RETURN NEW; END IF;
  sid:=OLD.id;
 ELSE sid:=NEW."sessaoId";
 END IF;
 IF EXISTS(SELECT 1 FROM "OrigemFaturamentoSessao" o JOIN "CancelamentoCobranca" c ON c."cobrancaId"=o."cobrancaId" WHERE o."sessaoId"=sid AND o.tipo='avulsa') THEN RAISE EXCEPTION 'Cobertura de cobranca cancelada exige conciliacao financeira'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER "Sessao_cancelamento_avulsa" BEFORE UPDATE ON "Sessao" FOR EACH ROW EXECUTE FUNCTION bloquear_cobertura_avulsa_cancelada();
CREATE TRIGGER "AjusteOrigemAvulsa_cancelamento" BEFORE INSERT ON "AjusteOrigemAvulsa" FOR EACH ROW EXECUTE FUNCTION bloquear_cobertura_avulsa_cancelada();
ALTER TABLE "EventoFinanceiro" DROP CONSTRAINT "EventoFinanceiro_recurso_check";
ALTER TABLE "EventoFinanceiro" ADD CONSTRAINT "EventoFinanceiro_recurso_check" CHECK(recurso IN ('regra_preco','snapshot_preco','cobranca','pagamento','estorno_pagamento','pacote','mensalidade','competencia_mensalidade','origem_sessao','ajuste_origem_mensal','compensacao_mensal','ajuste_origem_avulsa','compensacao_avulsa','aprovar_cancel_avulsa','cancelamento_avulsa'));
REVOKE ALL ON "AprovacaoCancelamentoAvulsa","CancelamentoOrigemAvulsa" FROM PUBLIC;
COMMIT;
