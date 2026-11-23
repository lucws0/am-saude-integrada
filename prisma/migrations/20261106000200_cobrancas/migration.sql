CREATE TABLE "Cobranca" (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 "clinicaId" uuid NOT NULL REFERENCES "Clinica"(id) ON DELETE RESTRICT,
 "pacienteId" uuid NOT NULL REFERENCES "Paciente"(id) ON DELETE RESTRICT,
 "responsavelId" uuid REFERENCES "ResponsavelPaciente"(id) ON DELETE RESTRICT,
 "autorId" uuid NOT NULL REFERENCES "Usuario"(id) ON DELETE RESTRICT,
 "chavePedido" uuid NOT NULL,
 "pedidoHash" char(64) NOT NULL CHECK("pedidoHash" ~ '^[a-f0-9]{64}$'),
 "emissaoTx" bigint NOT NULL DEFAULT txid_current(),
 vencimento date NOT NULL,
 "brutoCentavos" integer NOT NULL CHECK("brutoCentavos" BETWEEN 0 AND 999999999),
 "descontoCentavos" integer NOT NULL CHECK("descontoCentavos" BETWEEN 0 AND "brutoCentavos"),
 "liquidoCentavos" integer NOT NULL CHECK("liquidoCentavos"="brutoCentavos"-"descontoCentavos"),
 "motivoDesconto" varchar(24),
 "criadoEm" timestamptz(3) NOT NULL DEFAULT clock_timestamp(),
 UNIQUE("clinicaId","autorId","chavePedido"),
 CHECK (("descontoCentavos"=0 AND "motivoDesconto" IS NULL) OR ("descontoCentavos">0 AND "motivoDesconto" IS NOT NULL AND "motivoDesconto" IN ('acordo_comercial','cortesia','ajuste_contratual')))
);
CREATE INDEX "Cobranca_listagem_idx" ON "Cobranca"("clinicaId",vencimento,id);
CREATE TABLE "ItemCobranca" (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 "cobrancaId" uuid NOT NULL REFERENCES "Cobranca"(id) ON DELETE RESTRICT,
 "snapshotPrecoId" uuid NOT NULL UNIQUE REFERENCES "SnapshotPreco"(id) ON DELETE RESTRICT,
 ordem integer NOT NULL CHECK(ordem BETWEEN 0 AND 49),
 "valorCentavos" integer NOT NULL CHECK("valorCentavos" BETWEEN 0 AND 999999999),
 UNIQUE("cobrancaId",ordem)
);
CREATE FUNCTION preservar_cobranca() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'Emissao financeira imutavel'; END IF;
 IF NEW."emissaoTx"<>txid_current() THEN RAISE EXCEPTION 'Transacao de emissao invalida'; END IF;
 IF NOT EXISTS(SELECT 1 FROM "Paciente" p WHERE p.id=NEW."pacienteId" AND p."clinicaId"=NEW."clinicaId") OR NOT EXISTS(SELECT 1 FROM "Usuario" u WHERE u.id=NEW."autorId" AND u."clinicaId"=NEW."clinicaId") OR (NEW."responsavelId" IS NOT NULL AND NOT EXISTS(SELECT 1 FROM "ResponsavelPaciente" r WHERE r.id=NEW."responsavelId" AND r."pacienteId"=NEW."pacienteId")) THEN RAISE EXCEPTION 'Identidades de cobranca divergentes'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER "Cobranca_preservar" BEFORE INSERT OR UPDATE OR DELETE ON "Cobranca" FOR EACH ROW EXECUTE FUNCTION preservar_cobranca();
CREATE FUNCTION preservar_item_cobranca() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE c "Cobranca"; s "SnapshotPreco";
BEGIN
 IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'Item financeiro imutavel'; END IF;
 SELECT * INTO c FROM "Cobranca" WHERE id=NEW."cobrancaId";
 IF NOT FOUND OR c."emissaoTx"<>txid_current() THEN RAISE EXCEPTION 'Itens somente na transacao de emissao'; END IF;
 SELECT * INTO s FROM "SnapshotPreco" WHERE id=NEW."snapshotPrecoId";
 IF NOT FOUND OR s."clinicaId"<>c."clinicaId" OR s."autorId"<>c."autorId" OR NEW."valorCentavos" IS DISTINCT FROM (s.conteudo->>'valorCentavos')::integer THEN RAISE EXCEPTION 'Item diverge do snapshot'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER "ItemCobranca_preservar" BEFORE INSERT OR UPDATE OR DELETE ON "ItemCobranca" FOR EACH ROW EXECUTE FUNCTION preservar_item_cobranca();
CREATE FUNCTION conferir_total_cobranca() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE cid uuid; total bigint; quantidade integer; ultima integer; bruto integer;
BEGIN
 IF TG_TABLE_NAME='Cobranca' THEN cid=NEW.id; ELSE cid=NEW."cobrancaId"; END IF;
 SELECT "brutoCentavos" INTO bruto FROM "Cobranca" WHERE id=cid;
 SELECT count(*),COALESCE(sum("valorCentavos"),0),max(ordem) INTO quantidade,total,ultima FROM "ItemCobranca" WHERE "cobrancaId"=cid;
 IF quantidade NOT BETWEEN 1 AND 50 OR ultima<>quantidade-1 OR total<>bruto THEN RAISE EXCEPTION 'Itens e total de cobranca divergentes'; END IF;
 RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER "Cobranca_total" AFTER INSERT ON "Cobranca" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION conferir_total_cobranca();
CREATE CONSTRAINT TRIGGER "ItemCobranca_total" AFTER INSERT ON "ItemCobranca" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION conferir_total_cobranca();
ALTER TABLE "EventoFinanceiro" DROP CONSTRAINT "EventoFinanceiro_recurso_check";
ALTER TABLE "EventoFinanceiro" ADD CONSTRAINT "EventoFinanceiro_recurso_check" CHECK(recurso IN ('regra_preco','snapshot_preco','cobranca'));
REVOKE ALL ON "Cobranca","ItemCobranca" FROM PUBLIC;
