-- O valor do item continua sendo o total. O preço unitário permanece no snapshot imutável.
-- Linhas existentes equivalem a uma unidade, sem alterar cobranças ou pagamentos anteriores.
ALTER TABLE "ItemCobranca" ADD COLUMN quantidade integer NOT NULL DEFAULT 1
 CHECK (quantidade BETWEEN 1 AND 500);

CREATE OR REPLACE FUNCTION preservar_item_cobranca() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE c "Cobranca"; s "SnapshotPreco";
BEGIN
 IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'Item financeiro imutavel'; END IF;
 SELECT * INTO c FROM "Cobranca" WHERE id=NEW."cobrancaId";
 IF NOT FOUND OR c."emissaoTx"<>txid_current() THEN RAISE EXCEPTION 'Itens somente na transacao de emissao'; END IF;
 SELECT * INTO s FROM "SnapshotPreco" WHERE id=NEW."snapshotPrecoId";
 IF NOT FOUND OR s."clinicaId"<>c."clinicaId" OR s."autorId"<>c."autorId"
  OR NEW."valorCentavos"::bigint IS DISTINCT FROM (s.conteudo->>'valorCentavos')::bigint * NEW.quantidade::bigint
 THEN RAISE EXCEPTION 'Item diverge do snapshot e quantidade'; END IF;
 RETURN NEW;
END $$;
