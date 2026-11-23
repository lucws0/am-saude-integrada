ALTER TABLE "EventoFinanceiro" DROP CONSTRAINT "EventoFinanceiro_recurso_check";
ALTER TABLE "EventoFinanceiro" ADD CONSTRAINT "EventoFinanceiro_recurso_check" CHECK(recurso IN ('regra_preco','snapshot_preco','cobranca','pagamento','estorno_pagamento'));
CREATE TABLE "ReciboPagamento" (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 "pagamentoId" uuid NOT NULL UNIQUE REFERENCES "Pagamento"(id) ON DELETE RESTRICT,
 "clinicaId" uuid NOT NULL REFERENCES "Clinica"(id) ON DELETE RESTRICT,
 "autorId" uuid NOT NULL REFERENCES "Usuario"(id) ON DELETE RESTRICT,
 numero bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
 "emitidoEm" timestamptz(3) NOT NULL DEFAULT clock_timestamp()
);
CREATE FUNCTION preservar_recibo_pagamento() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'Recibo administrativo imutavel'; END IF;
 IF NOT EXISTS(SELECT 1 FROM "Pagamento" p WHERE p.id=NEW."pagamentoId" AND p."clinicaId"=NEW."clinicaId" AND p."autorId"=NEW."autorId") THEN RAISE EXCEPTION 'Identidades do recibo divergentes'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER "ReciboPagamento_preservar" BEFORE INSERT OR UPDATE OR DELETE ON "ReciboPagamento" FOR EACH ROW EXECUTE FUNCTION preservar_recibo_pagamento();
INSERT INTO "ReciboPagamento"("pagamentoId","clinicaId","autorId","emitidoEm") SELECT id,"clinicaId","autorId","criadoEm" FROM "Pagamento" ORDER BY "criadoEm",id;
CREATE FUNCTION criar_recibo_pagamento() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 INSERT INTO "ReciboPagamento"("pagamentoId","clinicaId","autorId") VALUES(NEW.id,NEW."clinicaId",NEW."autorId");
 RETURN NULL;
END $$;
CREATE TRIGGER "Pagamento_recibo" AFTER INSERT ON "Pagamento" FOR EACH ROW EXECUTE FUNCTION criar_recibo_pagamento();
CREATE INDEX "Pagamento_listagem_idx" ON "Pagamento"("clinicaId","criadoEm",id);
REVOKE ALL ON "ReciboPagamento" FROM PUBLIC;
REVOKE ALL ON SEQUENCE "ReciboPagamento_numero_seq" FROM PUBLIC;
