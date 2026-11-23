CREATE TABLE "AjusteFechamentoCaixa" (
  LIKE "FechamentoCaixa" INCLUDING DEFAULTS INCLUDING CONSTRAINTS,
  "fechamentoId" uuid NOT NULL REFERENCES "FechamentoCaixa"(id) ON DELETE RESTRICT,
  "versao" integer NOT NULL CHECK ("versao" >= 1),
  "anteriorId" uuid,
  "motivoAjuste" varchar(500) NOT NULL CHECK (char_length(btrim("motivoAjuste")) > 0),
  PRIMARY KEY (id),
  FOREIGN KEY ("caixaId", "clinicaId") REFERENCES "CaixaDiario"(id, "clinicaId") ON DELETE RESTRICT,
  UNIQUE ("fechamentoId", versao),
  UNIQUE ("clinicaId", "autorId", "chavePedido")
);

CREATE FUNCTION conferir_sequencia_ajuste_caixa() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE anterior "AjusteFechamentoCaixa"%ROWTYPE;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('recebiveis:'||NEW."clinicaId"::text,0));
  IF NOT EXISTS (SELECT 1 FROM "FechamentoCaixa" f
    WHERE f.id=NEW."fechamentoId" AND f."caixaId"=NEW."caixaId" AND f."clinicaId"=NEW."clinicaId")
  THEN RAISE EXCEPTION 'Fechamento fora do contexto do ajuste'; END IF;
  SELECT * INTO anterior FROM "AjusteFechamentoCaixa"
    WHERE "fechamentoId"=NEW."fechamentoId" ORDER BY versao DESC LIMIT 1;
  IF NEW.versao<>COALESCE(anterior.versao,0)+1 OR NEW."anteriorId" IS DISTINCT FROM anterior.id
  THEN RAISE EXCEPTION 'Revisao anterior do caixa mudou'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "AjusteFechamentoCaixa_contexto" BEFORE INSERT ON "AjusteFechamentoCaixa"
FOR EACH ROW EXECUTE FUNCTION conferir_sequencia_ajuste_caixa();
CREATE TRIGGER "AjusteFechamentoCaixa_proteger" BEFORE INSERT OR UPDATE OR DELETE ON "AjusteFechamentoCaixa"
FOR EACH ROW EXECUTE FUNCTION proteger_caixa_diario();
ALTER TABLE "EventoFinanceiro" DROP CONSTRAINT "EventoFinanceiro_recurso_check";
ALTER TABLE "EventoFinanceiro" ADD CONSTRAINT "EventoFinanceiro_recurso_check" CHECK (
  recurso IN ('regra_preco','snapshot_preco','cobranca','pagamento','estorno_pagamento','pacote',
  'mensalidade','competencia_mensalidade','origem_sessao','ajuste_origem_mensal','compensacao_mensal',
  'ajuste_origem_avulsa','compensacao_avulsa','aprovar_cancel_avulsa','cancelamento_avulsa',
  'aprov_cancel_recebida','cancel_avulsa_recebida','processamento_sessao','politica_faturamento',
  'despesa','liquidacao_despesa','caixa_diario','fechamento_caixa','ajuste_fechamento')
);

CREATE OR REPLACE FUNCTION auditar_caixa_diario() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE recurso_esperado text := CASE WHEN TG_TABLE_NAME='CaixaDiario' THEN 'caixa_diario' WHEN TG_TABLE_NAME='AjusteFechamentoCaixa' THEN 'ajuste_fechamento' ELSE 'fechamento_caixa' END;
BEGIN
  IF NOT EXISTS(SELECT 1 FROM "EventoFinanceiro" e WHERE e.recurso=recurso_esperado AND e.acao='criar'
    AND e."registroId"=NEW.id AND e."clinicaId"=NEW."clinicaId" AND e."atorId"=NEW."autorId"
    AND e."correlacaoId"=NEW."chavePedido" AND e.xmin::text=(txid_current()%4294967296)::text)
  THEN RAISE EXCEPTION 'Caixa exige auditoria nova na transacao'; END IF;
  RETURN NEW;
END $$;

CREATE CONSTRAINT TRIGGER "AjusteFechamentoCaixa_auditoria" AFTER INSERT ON "AjusteFechamentoCaixa"
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION auditar_caixa_diario();
