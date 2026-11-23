CREATE TABLE "Pacote" (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 "clinicaId" uuid NOT NULL REFERENCES "Clinica"(id) ON DELETE RESTRICT,
 "pacienteId" uuid NOT NULL REFERENCES "Paciente"(id) ON DELETE RESTRICT,
 "servicoId" uuid NOT NULL REFERENCES "Servico"(id) ON DELETE RESTRICT,
 "profissionalId" uuid NOT NULL REFERENCES "Profissional"(id) ON DELETE RESTRICT,
 "autorId" uuid NOT NULL REFERENCES "Usuario"(id) ON DELETE RESTRICT,
 "chavePedido" uuid NOT NULL,
 "pedidoHash" char(64) NOT NULL CHECK("pedidoHash" ~ '^[a-f0-9]{64}$'),
 "itemCobrancaId" uuid NOT NULL UNIQUE REFERENCES "ItemCobranca"(id) ON DELETE RESTRICT,
 quantidade integer NOT NULL CHECK(quantidade BETWEEN 1 AND 500),
 "iniciaEm" date NOT NULL,
 "validadeAte" date CHECK("validadeAte">="iniciaEm"),
 "criadoEm" timestamptz(3) NOT NULL DEFAULT clock_timestamp(),
 UNIQUE("clinicaId","autorId","chavePedido")
);
CREATE INDEX "Pacote_paciente_idx" ON "Pacote"("clinicaId","pacienteId",id);
CREATE FUNCTION preservar_contrato_pacote() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE c "Cobranca"; i "ItemCobranca"; s "SnapshotPreco";
BEGIN
 IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'Contrato de pacote imutavel'; END IF;
 SELECT * INTO i FROM "ItemCobranca" WHERE id=NEW."itemCobrancaId";
 IF NOT FOUND THEN RAISE EXCEPTION 'Item de venda inexistente'; END IF;
 SELECT * INTO c FROM "Cobranca" WHERE id=i."cobrancaId";
 SELECT * INTO s FROM "SnapshotPreco" WHERE id=i."snapshotPrecoId";
 IF c."emissaoTx"<>txid_current() OR c."clinicaId"<>NEW."clinicaId"
 OR c."pacienteId"<>NEW."pacienteId" OR c."autorId"<>NEW."autorId"
 OR c."chavePedido"<>NEW."chavePedido" OR c."pedidoHash"<>NEW."pedidoHash"
 OR i.quantidade<>NEW.quantidade OR i.ordem<>0
 OR s."servicoId"<>NEW."servicoId" OR s."profissionalId"<>NEW."profissionalId"
 OR c."brutoCentavos"<>i."valorCentavos" OR c."descontoCentavos"<>0 OR i."valorCentavos"<=0
 THEN RAISE EXCEPTION 'Contrato diverge da venda'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER "Pacote_preservar" BEFORE INSERT OR UPDATE OR DELETE ON "Pacote"
 FOR EACH ROW EXECUTE FUNCTION preservar_contrato_pacote();
ALTER TABLE "EventoFinanceiro" DROP CONSTRAINT "EventoFinanceiro_recurso_check";
ALTER TABLE "EventoFinanceiro" ADD CONSTRAINT "EventoFinanceiro_recurso_check"
 CHECK(recurso IN ('regra_preco','snapshot_preco','cobranca','pagamento','estorno_pagamento','pacote'));
REVOKE ALL ON "Pacote" FROM PUBLIC;
