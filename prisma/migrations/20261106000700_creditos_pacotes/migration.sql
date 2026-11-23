-- Ativação explícita; reserva/consumo serão liberados somente com suas próprias constraints.
CREATE TABLE "MovimentoPacote" (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 "pacoteId" uuid NOT NULL REFERENCES "Pacote"(id) ON DELETE RESTRICT,
 "clinicaId" uuid NOT NULL REFERENCES "Clinica"(id) ON DELETE RESTRICT,
 "autorId" uuid NOT NULL REFERENCES "Usuario"(id) ON DELETE RESTRICT,
 "chavePedido" uuid NOT NULL,
 "pedidoHash" char(64) NOT NULL CHECK("pedidoHash" ~ '^[a-f0-9]{64}$'),
 sequencia integer NOT NULL CHECK(sequencia>0),
 tipo varchar(16) NOT NULL CHECK(tipo IN ('credito','cancelamento')),
 "criadoEm" timestamptz(3) NOT NULL DEFAULT clock_timestamp(),
 UNIQUE("pacoteId",sequencia),
 UNIQUE("pacoteId",tipo),
 UNIQUE("clinicaId","autorId","chavePedido")
);
CREATE FUNCTION proteger_credito_pacote() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE p "Pacote"; c "Cobranca"; recebido bigint; ultima integer;
BEGIN
 IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'Movimento de pacote imutavel'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('recebiveis:'||NEW."clinicaId"::text,0));
 SELECT * INTO p FROM "Pacote" WHERE id=NEW."pacoteId";
 IF NOT FOUND OR p."clinicaId"<>NEW."clinicaId" OR NOT EXISTS(SELECT 1 FROM "Usuario" WHERE id=NEW."autorId" AND "clinicaId"=NEW."clinicaId") THEN RAISE EXCEPTION 'Movimento fora do escopo'; END IF;
 SELECT COALESCE(max(sequencia),0) INTO ultima FROM "MovimentoPacote" WHERE "pacoteId"=p.id;
 IF NEW.sequencia<>ultima+1 OR EXISTS(SELECT 1 FROM "MovimentoPacote" WHERE "pacoteId"=p.id AND tipo='cancelamento') THEN RAISE EXCEPTION 'Sequencia ou estado invalido'; END IF;
 IF NEW.tipo='credito' THEN
  IF ultima<>0 THEN RAISE EXCEPTION 'Credito ja concedido'; END IF;
  SELECT c0.* INTO c FROM "Cobranca" c0 JOIN "ItemCobranca" i ON i."cobrancaId"=c0.id WHERE i.id=p."itemCobrancaId";
  SELECT COALESCE(sum(a."valorCentavos"),0) INTO recebido FROM "AlocacaoPagamento" a WHERE a."cobrancaId"=c.id AND NOT EXISTS(SELECT 1 FROM "EstornoPagamento" e WHERE e."pagamentoId"=a."pagamentoId");
  IF recebido<>c."liquidoCentavos" OR EXISTS(SELECT 1 FROM "CancelamentoCobranca" WHERE "cobrancaId"=c.id) THEN RAISE EXCEPTION 'Credito exige quitacao integral'; END IF;
 ELSE
  IF ultima<>1 OR NOT EXISTS(SELECT 1 FROM "MovimentoPacote" WHERE "pacoteId"=p.id AND tipo='credito') THEN RAISE EXCEPTION 'Cancelamento exige credito sem uso'; END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER "MovimentoPacote_preservar" BEFORE INSERT OR UPDATE OR DELETE ON "MovimentoPacote" FOR EACH ROW EXECUTE FUNCTION proteger_credito_pacote();
CREATE FUNCTION bloquear_estorno_pacote_creditado() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('recebiveis:'||NEW."clinicaId"::text,0));
 IF EXISTS(
  SELECT 1 FROM "AlocacaoPagamento" a JOIN "ItemCobranca" i ON i."cobrancaId"=a."cobrancaId"
  JOIN "Pacote" p ON p."itemCobrancaId"=i.id
  WHERE a."pagamentoId"=NEW."pagamentoId"
  AND EXISTS(SELECT 1 FROM "MovimentoPacote" m WHERE m."pacoteId"=p.id AND m.tipo='credito')
  AND NOT EXISTS(SELECT 1 FROM "MovimentoPacote" m WHERE m."pacoteId"=p.id AND m.tipo='cancelamento')
 ) THEN RAISE EXCEPTION USING ERRCODE='23514', MESSAGE='Cancele o credito do pacote antes do estorno'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER "EstornoPagamento_pacote" BEFORE INSERT ON "EstornoPagamento" FOR EACH ROW EXECUTE FUNCTION bloquear_estorno_pacote_creditado();
REVOKE ALL ON "MovimentoPacote" FROM PUBLIC;
