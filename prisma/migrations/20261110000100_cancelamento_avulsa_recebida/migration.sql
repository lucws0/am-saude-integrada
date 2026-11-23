BEGIN;
LOCK TABLE "Sessao","OrigemFaturamentoSessao","CancelamentoCobranca","Pagamento","AlocacaoPagamento","EstornoPagamento" IN SHARE ROW EXCLUSIVE MODE;
CREATE TABLE "AprovacaoCancelamentoRecebido" (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), "clinicaId" uuid NOT NULL REFERENCES "Clinica"(id),
 "sessaoId" uuid NOT NULL REFERENCES "OrigemFaturamentoSessao"("sessaoId"), "cobrancaId" uuid NOT NULL REFERENCES "Cobranca"(id),
 "compensacaoId" uuid NOT NULL REFERENCES "CompensacaoOrigemAvulsa"(id), "autorizadorId" uuid NOT NULL REFERENCES "Usuario"(id),
 "chavePedido" uuid NOT NULL, "pedidoHash" char(64) NOT NULL CHECK("pedidoHash" ~ '^[a-f0-9]{64}$'),
 "assinaturaConferida" char(64) NOT NULL CHECK("assinaturaConferida" ~ '^[a-f0-9]{64}$'),
 "anteriorId" uuid UNIQUE REFERENCES "AprovacaoCancelamentoRecebido"(id),
 "versaoSessao" integer NOT NULL CHECK("versaoSessao" BETWEEN 3 AND 2147483646), estado varchar(12) NOT NULL CHECK(estado IN ('faltou','cancelado')),
 "valorConferidoCentavos" integer NOT NULL CHECK("valorConferidoCentavos" BETWEEN 0 AND 999999999),
 "quantidadePagamentos" integer NOT NULL CHECK("quantidadePagamentos" BETWEEN 1 AND 100),
 motivo varchar(24) NOT NULL CHECK(motivo IN ('erro_emissao','solicitacao_paciente','desistencia')),
 "confirmarCancelamento" boolean NOT NULL CHECK("confirmarCancelamento"), "confirmarConciliacao" boolean NOT NULL CHECK("confirmarConciliacao"),
 "criadoEm" timestamptz(3) NOT NULL DEFAULT clock_timestamp(),
 CONSTRAINT "AprovacaoCancelamentoRecebido_pedido_key" UNIQUE("clinicaId","autorizadorId","chavePedido")
);
CREATE UNIQUE INDEX "AprovacaoCancelamentoRecebido_raiz_idx" ON "AprovacaoCancelamentoRecebido"("sessaoId","versaoSessao") WHERE "anteriorId" IS NULL;
CREATE INDEX "AprovacaoCancelamentoRecebido_sessao_idx" ON "AprovacaoCancelamentoRecebido"("sessaoId","versaoSessao");
CREATE TABLE "ConciliacaoPagamentoAvulsa" (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), "aprovacaoId" uuid NOT NULL REFERENCES "AprovacaoCancelamentoRecebido"(id),
 "pagamentoId" uuid NOT NULL REFERENCES "Pagamento"(id), "estornoId" uuid NOT NULL REFERENCES "EstornoPagamento"(id),
 "valorAlocadoCentavos" integer NOT NULL CHECK("valorAlocadoCentavos" BETWEEN 1 AND 999999999),
 disposicao varchar(32) NOT NULL CHECK(disposicao IN ('devolucao_declarada','sem_movimentacao_declarada')),
 referencia varchar(80) NOT NULL CHECK(length(referencia) BETWEEN 3 AND 80 AND referencia ~ '^[A-Za-z0-9][A-Za-z0-9._:/-]*$'),
 "criadoEm" timestamptz(3) NOT NULL DEFAULT clock_timestamp(),
 CONSTRAINT "ConciliacaoPagamentoAvulsa_pagamento_key" UNIQUE("aprovacaoId","pagamentoId")
);
CREATE TABLE "CancelamentoRecebidoAvulsa" (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), "clinicaId" uuid NOT NULL REFERENCES "Clinica"(id),
 "sessaoId" uuid NOT NULL REFERENCES "OrigemFaturamentoSessao"("sessaoId"), "cobrancaId" uuid NOT NULL UNIQUE REFERENCES "Cobranca"(id),
 "aprovacaoId" uuid NOT NULL UNIQUE REFERENCES "AprovacaoCancelamentoRecebido"(id),
 "cancelamentoCobrancaId" uuid NOT NULL UNIQUE REFERENCES "CancelamentoCobranca"(id),
 "executorId" uuid NOT NULL REFERENCES "Usuario"(id), "chavePedido" uuid NOT NULL,
 "pedidoHash" char(64) NOT NULL CHECK("pedidoHash" ~ '^[a-f0-9]{64}$'), "versaoSessao" integer NOT NULL CHECK("versaoSessao" BETWEEN 3 AND 2147483646),
 "criadoEm" timestamptz(3) NOT NULL DEFAULT clock_timestamp(),
 CONSTRAINT "CancelamentoRecebidoAvulsa_pedido_key" UNIQUE("clinicaId","executorId","chavePedido")
);
CREATE INDEX "CancelamentoRecebidoAvulsa_sessao_idx" ON "CancelamentoRecebidoAvulsa"("clinicaId","sessaoId");
CREATE FUNCTION validar_cancel_recebido(a "AprovacaoCancelamentoRecebido",permitido uuid DEFAULT NULL,conferir_itens boolean DEFAULT true) RETURNS void LANGUAGE plpgsql AS $$
DECLARE s "Sessao"; o "OrigemFaturamentoSessao"; c "Cobranca"; p "CompensacaoOrigemAvulsa"; n bigint;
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
 THEN RAISE EXCEPTION 'Aprovacao recebida diverge da sessao, cobertura, valor ou admin'; END IF;
 IF EXISTS(SELECT 1 FROM "CancelamentoCobranca" WHERE "cobrancaId"=c.id AND (permitido IS NULL OR id<>permitido)) THEN RAISE EXCEPTION 'Cobranca recebida ja cancelada'; END IF;
 SELECT count(*) INTO n FROM "AlocacaoPagamento" WHERE "cobrancaId"=c.id;
 IF n NOT BETWEEN 1 AND 100 OR n<>a."quantidadePagamentos" THEN RAISE EXCEPTION 'Conjunto de pagamentos recebidos diverge da aprovacao'; END IF;
 IF EXISTS(SELECT 1 FROM "AlocacaoPagamento" b LEFT JOIN "Pagamento" pg ON pg.id=b."pagamentoId"
  LEFT JOIN "EstornoPagamento" e ON e."pagamentoId"=pg.id AND e."clinicaId"=a."clinicaId"
  WHERE b."cobrancaId"=c.id AND (pg.id IS NULL OR pg."clinicaId"<>a."clinicaId" OR pg."valorCentavos"<>b."valorCentavos" OR e.id IS NULL
   OR (SELECT count(*) FROM "AlocacaoPagamento" x WHERE x."pagamentoId"=pg.id)<>1
   OR NOT EXISTS(SELECT 1 FROM "ReciboPagamento" r WHERE r."pagamentoId"=pg.id AND r."clinicaId"=a."clinicaId")))
 THEN RAISE EXCEPTION 'Cancelamento recebido exige pagamentos exclusivos, recibos e estornos anteriores'; END IF;
 IF conferir_itens THEN
  IF (SELECT count(*) FROM "ConciliacaoPagamentoAvulsa" WHERE "aprovacaoId"=a.id)<>n
   OR EXISTS(SELECT 1 FROM "AlocacaoPagamento" b JOIN "EstornoPagamento" e ON e."pagamentoId"=b."pagamentoId"
    LEFT JOIN "ConciliacaoPagamentoAvulsa" x ON x."aprovacaoId"=a.id AND x."pagamentoId"=b."pagamentoId"
    WHERE b."cobrancaId"=c.id AND (x.id IS NULL OR x."estornoId"<>e.id OR x."valorAlocadoCentavos"<>b."valorCentavos" OR (e.motivo='devolucao' AND x.disposicao<>'devolucao_declarada')))
  THEN RAISE EXCEPTION 'Conciliacao recebida incompleta ou divergente dos pagamentos'; END IF;
 END IF;
END $$;
CREATE FUNCTION proteger_aprovacao_recebida() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE pai "AprovacaoCancelamentoRecebido";
BEGIN
 IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'Aprovacao recebida imutavel'; END IF;
 PERFORM validar_cancel_recebido(NEW,NULL,false);
 IF NEW."anteriorId" IS NOT NULL THEN
  SELECT * INTO pai FROM "AprovacaoCancelamentoRecebido" WHERE id=NEW."anteriorId";
  IF pai.id IS NULL OR (pai."clinicaId",pai."sessaoId",pai."cobrancaId",pai."compensacaoId",pai."versaoSessao") IS DISTINCT FROM (NEW."clinicaId",NEW."sessaoId",NEW."cobrancaId",NEW."compensacaoId",NEW."versaoSessao")
   OR EXISTS(SELECT 1 FROM "AprovacaoCancelamentoRecebido" WHERE "anteriorId"=pai.id)
   OR EXISTS(SELECT 1 FROM "CancelamentoRecebidoAvulsa" WHERE "aprovacaoId"=pai.id)
  THEN RAISE EXCEPTION 'Sucessora recebida invalida'; END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER "AprovacaoCancelamentoRecebido_preservar" BEFORE INSERT OR UPDATE OR DELETE ON "AprovacaoCancelamentoRecebido" FOR EACH ROW EXECUTE FUNCTION proteger_aprovacao_recebida();
CREATE FUNCTION proteger_conciliacao_avulsa() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE a "AprovacaoCancelamentoRecebido";
BEGIN
 IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'Conciliacao recebida imutavel'; END IF;
 SELECT * INTO a FROM "AprovacaoCancelamentoRecebido" WHERE id=NEW."aprovacaoId";
 IF a.id IS NULL OR NOT EXISTS(SELECT 1 FROM "AprovacaoCancelamentoRecebido" z WHERE z.id=a.id AND z.xmin::text=(txid_current()%4294967296)::text)
  THEN RAISE EXCEPTION 'Conciliacao exige aprovacao nova na mesma transacao'; END IF;
 IF NOT EXISTS(SELECT 1 FROM "AlocacaoPagamento" b JOIN "EstornoPagamento" e ON e."pagamentoId"=b."pagamentoId"
  WHERE b."cobrancaId"=a."cobrancaId" AND b."pagamentoId"=NEW."pagamentoId" AND e.id=NEW."estornoId" AND e."clinicaId"=a."clinicaId"
   AND b."valorCentavos"=NEW."valorAlocadoCentavos" AND (e.motivo<>'devolucao' OR NEW.disposicao='devolucao_declarada'))
  THEN RAISE EXCEPTION 'Conciliacao diverge do pagamento ou estorno'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER "ConciliacaoPagamentoAvulsa_preservar" BEFORE INSERT OR UPDATE OR DELETE ON "ConciliacaoPagamentoAvulsa" FOR EACH ROW EXECUTE FUNCTION proteger_conciliacao_avulsa();
CREATE FUNCTION proteger_cancelamento_recebido() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE a "AprovacaoCancelamentoRecebido"; c "CancelamentoCobranca";
BEGIN
 IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'Cancelamento recebido imutavel'; END IF;
 SELECT * INTO a FROM "AprovacaoCancelamentoRecebido" WHERE id=NEW."aprovacaoId";
 SELECT * INTO c FROM "CancelamentoCobranca" WHERE id=NEW."cancelamentoCobrancaId";
 IF a.id IS NULL OR c.id IS NULL OR NOT admin_correcao_avulsa(NEW."executorId",NEW."clinicaId")
  OR (a."clinicaId",c."clinicaId",a."sessaoId",a."cobrancaId",c."cobrancaId",c."autorId",c."chavePedido",c."pedidoHash",c.motivo,a."versaoSessao") IS DISTINCT FROM
   (NEW."clinicaId",NEW."clinicaId",NEW."sessaoId",NEW."cobrancaId",NEW."cobrancaId",NEW."executorId",NEW."chavePedido",NEW."pedidoHash",a.motivo,NEW."versaoSessao")
  OR EXISTS(SELECT 1 FROM "AprovacaoCancelamentoRecebido" WHERE "anteriorId"=a.id)
  OR NOT EXISTS(SELECT 1 FROM "CancelamentoCobranca" x WHERE x.id=c.id AND x.xmin::text=(txid_current()%4294967296)::text)
 THEN RAISE EXCEPTION 'Cancelamento recebido diverge da aprovacao ou registro financeiro novo'; END IF;
 PERFORM validar_cancel_recebido(a,c.id);
 RETURN NEW;
END $$;
CREATE TRIGGER "CancelamentoRecebidoAvulsa_preservar" BEFORE INSERT OR UPDATE OR DELETE ON "CancelamentoRecebidoAvulsa" FOR EACH ROW EXECUTE FUNCTION proteger_cancelamento_recebido();
CREATE FUNCTION conferir_auditoria_recebida() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE recurso_auditoria text; autor uuid; permitido uuid;
BEGIN
 IF TG_TABLE_NAME='AprovacaoCancelamentoRecebido' THEN
  recurso_auditoria:='aprov_cancel_recebida';autor:=NEW."autorizadorId";
  SELECT "cancelamentoCobrancaId" INTO permitido FROM "CancelamentoRecebidoAvulsa" WHERE "aprovacaoId"=NEW.id;
  PERFORM validar_cancel_recebido(NEW,permitido);
 ELSE
  recurso_auditoria:='cancel_avulsa_recebida';autor:=NEW."executorId";
  IF NOT admin_correcao_avulsa(autor,NEW."clinicaId") THEN RAISE EXCEPTION 'Cancelamento recebido exige admin ativo no fechamento'; END IF;
  PERFORM validar_cancel_recebido((SELECT a FROM "AprovacaoCancelamentoRecebido" a WHERE a.id=NEW."aprovacaoId"),NEW."cancelamentoCobrancaId");
  IF NOT EXISTS(SELECT 1 FROM "EventoFinanceiro" e WHERE e.recurso='cobranca' AND e.acao='cancelar' AND e."registroId"=NEW."cobrancaId" AND e."atorId"=autor AND e."clinicaId"=NEW."clinicaId" AND e."correlacaoId"=NEW."chavePedido" AND e.xmin::text=(txid_current()%4294967296)::text)
   THEN RAISE EXCEPTION 'Cancelamento recebido exige auditoria financeira nova'; END IF;
 END IF;
 IF NOT EXISTS(SELECT 1 FROM "EventoFinanceiro" e WHERE e.recurso=recurso_auditoria AND e.acao='aplicar' AND e."registroId"=NEW.id AND e."atorId"=autor AND e."clinicaId"=NEW."clinicaId" AND e."correlacaoId"=NEW."chavePedido" AND e.xmin::text=(txid_current()%4294967296)::text)
  THEN RAISE EXCEPTION 'Conciliacao recebida exige auditoria na mesma transacao'; END IF;
 RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER "AprovacaoCancelamentoRecebido_auditoria" AFTER INSERT ON "AprovacaoCancelamentoRecebido" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION conferir_auditoria_recebida();
CREATE CONSTRAINT TRIGGER "CancelamentoRecebidoAvulsa_auditoria" AFTER INSERT ON "CancelamentoRecebidoAvulsa" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION conferir_auditoria_recebida();
CREATE OR REPLACE FUNCTION conferir_cancelamento_avulsa_autorizado() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE a "AprovacaoCancelamentoAvulsa"; recebida "AprovacaoCancelamentoRecebido";
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('recebiveis:'||NEW."clinicaId"::text,0));
 IF NOT EXISTS(SELECT 1 FROM "OrigemFaturamentoSessao" WHERE "cobrancaId"=NEW."cobrancaId" AND tipo='avulsa') THEN RETURN NEW; END IF;
 IF EXISTS(SELECT 1 FROM "AlocacaoPagamento" WHERE "cobrancaId"=NEW."cobrancaId") THEN
  SELECT p.* INTO recebida FROM "AprovacaoCancelamentoRecebido" p JOIN "Sessao" s ON s.id=p."sessaoId"
   WHERE p."cobrancaId"=NEW."cobrancaId" AND p."clinicaId"=NEW."clinicaId" AND p."versaoSessao"=s.versao
    AND NOT EXISTS(SELECT 1 FROM "AprovacaoCancelamentoRecebido" n WHERE n."anteriorId"=p.id)
    AND NOT EXISTS(SELECT 1 FROM "CancelamentoRecebidoAvulsa" r WHERE r."aprovacaoId"=p.id);
  IF recebida.id IS NULL OR recebida.motivo<>NEW.motivo OR NOT admin_correcao_avulsa(NEW."autorId",NEW."clinicaId") THEN RAISE EXCEPTION 'Cobranca recebida exige conciliacao e aprovacao monetaria propria'; END IF;
  PERFORM validar_cancel_recebido(recebida);
  RETURN NEW;
 END IF;
 SELECT p.* INTO a FROM "AprovacaoCancelamentoAvulsa" p JOIN "Sessao" s ON s.id=p."sessaoId"
  WHERE p."cobrancaId"=NEW."cobrancaId" AND p."clinicaId"=NEW."clinicaId" AND p."versaoSessao"=s.versao
  AND NOT EXISTS(SELECT 1 FROM "AprovacaoCancelamentoAvulsa" n WHERE n."anteriorId"=p.id)
  AND NOT EXISTS(SELECT 1 FROM "CancelamentoOrigemAvulsa" r WHERE r."aprovacaoId"=p.id);
 IF a.id IS NULL OR a.motivo<>NEW.motivo OR NOT admin_correcao_avulsa(NEW."autorId",NEW."clinicaId") THEN RAISE EXCEPTION 'Cobranca avulsa vinculada exige compensacao e aprovacao monetaria'; END IF;
 PERFORM validar_aprovacao_cancelamento_avulsa(a);
 RETURN NEW;
END $$;
CREATE OR REPLACE FUNCTION conferir_vinculo_cancelamento_avulsa() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF EXISTS(SELECT 1 FROM "OrigemFaturamentoSessao" WHERE tipo='avulsa' AND "cobrancaId"=NEW."cobrancaId")
  AND NOT EXISTS(SELECT 1 FROM "CancelamentoOrigemAvulsa" r WHERE r."cancelamentoCobrancaId"=NEW.id AND r."cobrancaId"=NEW."cobrancaId" AND r."executorId"=NEW."autorId" AND r."clinicaId"=NEW."clinicaId" AND r."chavePedido"=NEW."chavePedido")
  AND NOT EXISTS(SELECT 1 FROM "CancelamentoRecebidoAvulsa" r WHERE r."cancelamentoCobrancaId"=NEW.id AND r."cobrancaId"=NEW."cobrancaId" AND r."executorId"=NEW."autorId" AND r."clinicaId"=NEW."clinicaId" AND r."chavePedido"=NEW."chavePedido")
 THEN RAISE EXCEPTION 'Cancelamento avulso exige compensacao monetaria atomica'; END IF;
 RETURN NULL;
END $$;
ALTER TABLE "EventoFinanceiro" DROP CONSTRAINT "EventoFinanceiro_recurso_check";
ALTER TABLE "EventoFinanceiro" ADD CONSTRAINT "EventoFinanceiro_recurso_check" CHECK(recurso IN ('regra_preco','snapshot_preco','cobranca','pagamento','estorno_pagamento','pacote','mensalidade','competencia_mensalidade','origem_sessao','ajuste_origem_mensal','compensacao_mensal','ajuste_origem_avulsa','compensacao_avulsa','aprovar_cancel_avulsa','cancelamento_avulsa','aprov_cancel_recebida','cancel_avulsa_recebida'));
REVOKE ALL ON "AprovacaoCancelamentoRecebido","ConciliacaoPagamentoAvulsa","CancelamentoRecebidoAvulsa" FROM PUBLIC;
COMMIT;
