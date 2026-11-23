CREATE TABLE "Pagamento" (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 "clinicaId" uuid NOT NULL REFERENCES "Clinica"(id) ON DELETE RESTRICT,
 "autorId" uuid NOT NULL REFERENCES "Usuario"(id) ON DELETE RESTRICT,
 "chavePedido" uuid NOT NULL,
 "pedidoHash" char(64) NOT NULL CHECK("pedidoHash" ~ '^[a-f0-9]{64}$'),
 metodo varchar(16) NOT NULL CHECK(metodo IN ('pix','cartao','dinheiro','convenio')),
 "valorCentavos" integer NOT NULL CHECK("valorCentavos" BETWEEN 1 AND 999999999),
 "recebidoEm" timestamptz(3) NOT NULL,
 "criadoEm" timestamptz(3) NOT NULL DEFAULT clock_timestamp(),
 UNIQUE("clinicaId","autorId","chavePedido")
);
CREATE TABLE "AlocacaoPagamento" (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 "pagamentoId" uuid NOT NULL REFERENCES "Pagamento"(id) ON DELETE RESTRICT,
 "cobrancaId" uuid NOT NULL REFERENCES "Cobranca"(id) ON DELETE RESTRICT,
 "valorCentavos" integer NOT NULL CHECK("valorCentavos" BETWEEN 1 AND 999999999),
 UNIQUE("pagamentoId","cobrancaId")
);
CREATE INDEX "AlocacaoPagamento_cobranca_idx" ON "AlocacaoPagamento"("cobrancaId");
CREATE TABLE "EstornoPagamento" (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 "pagamentoId" uuid NOT NULL UNIQUE REFERENCES "Pagamento"(id) ON DELETE RESTRICT,
 "clinicaId" uuid NOT NULL REFERENCES "Clinica"(id) ON DELETE RESTRICT,
 "autorId" uuid NOT NULL REFERENCES "Usuario"(id) ON DELETE RESTRICT,
 "chavePedido" uuid NOT NULL,
 "pedidoHash" char(64) NOT NULL CHECK("pedidoHash" ~ '^[a-f0-9]{64}$'),
 motivo varchar(24) NOT NULL CHECK(motivo IN ('erro_lancamento','devolucao','duplicidade')),
 "criadoEm" timestamptz(3) NOT NULL DEFAULT clock_timestamp(),
 UNIQUE("clinicaId","autorId","chavePedido")
);
CREATE TABLE "CancelamentoCobranca" (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 "cobrancaId" uuid NOT NULL UNIQUE REFERENCES "Cobranca"(id) ON DELETE RESTRICT,
 "clinicaId" uuid NOT NULL REFERENCES "Clinica"(id) ON DELETE RESTRICT,
 "autorId" uuid NOT NULL REFERENCES "Usuario"(id) ON DELETE RESTRICT,
 "chavePedido" uuid NOT NULL,
 "pedidoHash" char(64) NOT NULL CHECK("pedidoHash" ~ '^[a-f0-9]{64}$'),
 motivo varchar(24) NOT NULL CHECK(motivo IN ('erro_emissao','solicitacao_paciente','desistencia')),
 "criadoEm" timestamptz(3) NOT NULL DEFAULT clock_timestamp(),
 UNIQUE("clinicaId","autorId","chavePedido")
);
CREATE FUNCTION proteger_razao_recebiveis() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE cid uuid; p "Pagamento"; c "Cobranca"; recebido bigint; alocado bigint;
BEGIN
 IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'Razao financeira imutavel'; END IF;
 IF TG_TABLE_NAME='AlocacaoPagamento' THEN
   SELECT "clinicaId" INTO cid FROM "Pagamento" WHERE id=NEW."pagamentoId";
 ELSE cid=NEW."clinicaId"; END IF;
 IF cid IS NULL THEN RAISE EXCEPTION 'Clinica financeira inexistente'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('recebiveis:'||cid::text,0));
 IF TG_TABLE_NAME<>'AlocacaoPagamento' THEN
   IF NOT EXISTS(SELECT 1 FROM "Usuario" u WHERE u.id=NEW."autorId" AND u."clinicaId"=cid) THEN RAISE EXCEPTION 'Autor financeiro divergente'; END IF;
 END IF;
 IF TG_TABLE_NAME='Pagamento' THEN RETURN NEW; END IF;
 IF TG_TABLE_NAME IN ('AlocacaoPagamento','EstornoPagamento') THEN
   SELECT * INTO p FROM "Pagamento" WHERE id=NEW."pagamentoId";
   IF NOT FOUND OR p."clinicaId"<>cid THEN RAISE EXCEPTION 'Pagamento fora do escopo'; END IF;
   IF TG_TABLE_NAME='EstornoPagamento' THEN RETURN NEW; END IF;
   IF EXISTS(SELECT 1 FROM "EstornoPagamento" WHERE "pagamentoId"=p.id) THEN RAISE EXCEPTION 'Pagamento ja estornado'; END IF;
 END IF;
 SELECT * INTO c FROM "Cobranca" WHERE id=NEW."cobrancaId";
 IF NOT FOUND OR c."clinicaId"<>cid THEN RAISE EXCEPTION 'Cobranca fora do escopo'; END IF;
 IF EXISTS(SELECT 1 FROM "CancelamentoCobranca" WHERE "cobrancaId"=c.id) THEN RAISE EXCEPTION 'Cobranca ja cancelada'; END IF;
 SELECT COALESCE(sum(a."valorCentavos"),0) INTO recebido FROM "AlocacaoPagamento" a WHERE a."cobrancaId"=c.id AND NOT EXISTS(SELECT 1 FROM "EstornoPagamento" e WHERE e."pagamentoId"=a."pagamentoId");
 IF TG_TABLE_NAME='CancelamentoCobranca' THEN
   IF recebido<>0 THEN RAISE EXCEPTION 'Estorne recebimentos antes de cancelar'; END IF;
 ELSE
   SELECT COALESCE(sum("valorCentavos"),0) INTO alocado FROM "AlocacaoPagamento" WHERE "pagamentoId"=p.id;
   IF recebido+NEW."valorCentavos">c."liquidoCentavos" OR alocado+NEW."valorCentavos">p."valorCentavos" THEN RAISE EXCEPTION 'Alocacao excede saldo ou pagamento'; END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER "Pagamento_proteger" BEFORE INSERT OR UPDATE OR DELETE ON "Pagamento" FOR EACH ROW EXECUTE FUNCTION proteger_razao_recebiveis();
CREATE TRIGGER "AlocacaoPagamento_proteger" BEFORE INSERT OR UPDATE OR DELETE ON "AlocacaoPagamento" FOR EACH ROW EXECUTE FUNCTION proteger_razao_recebiveis();
CREATE TRIGGER "EstornoPagamento_proteger" BEFORE INSERT OR UPDATE OR DELETE ON "EstornoPagamento" FOR EACH ROW EXECUTE FUNCTION proteger_razao_recebiveis();
CREATE TRIGGER "CancelamentoCobranca_proteger" BEFORE INSERT OR UPDATE OR DELETE ON "CancelamentoCobranca" FOR EACH ROW EXECUTE FUNCTION proteger_razao_recebiveis();
CREATE FUNCTION conferir_alocacoes_pagamento() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE pid uuid; total bigint; quantidade integer; valor integer;
BEGIN
 IF TG_TABLE_NAME='Pagamento' THEN pid=NEW.id; ELSE pid=NEW."pagamentoId"; END IF;
 SELECT "valorCentavos" INTO valor FROM "Pagamento" WHERE id=pid;
 SELECT count(*),COALESCE(sum("valorCentavos"),0) INTO quantidade,total FROM "AlocacaoPagamento" WHERE "pagamentoId"=pid;
 IF quantidade NOT BETWEEN 1 AND 50 OR total<>valor THEN RAISE EXCEPTION 'Pagamento exige alocacao integral explicita'; END IF;
 RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER "Pagamento_alocar" AFTER INSERT ON "Pagamento" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION conferir_alocacoes_pagamento();
CREATE CONSTRAINT TRIGGER "AlocacaoPagamento_total" AFTER INSERT ON "AlocacaoPagamento" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION conferir_alocacoes_pagamento();
ALTER TABLE "EventoFinanceiro" DROP CONSTRAINT "EventoFinanceiro_acao_check";
ALTER TABLE "EventoFinanceiro" ADD CONSTRAINT "EventoFinanceiro_acao_check" CHECK(acao IN ('criar','substituir','aplicar','cancelar','estornar'));
CREATE INDEX "Cobranca_paciente_idx" ON "Cobranca"("clinicaId","pacienteId",vencimento,id);
REVOKE ALL ON "Pagamento","AlocacaoPagamento","EstornoPagamento","CancelamentoCobranca" FROM PUBLIC;
