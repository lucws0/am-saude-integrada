CREATE TABLE "Despesa" (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "clinicaId" uuid NOT NULL REFERENCES "Clinica"(id) ON DELETE RESTRICT,
  "autorId" uuid NOT NULL,
  "chavePedido" uuid NOT NULL,
  "pedidoHash" char(64) NOT NULL CHECK ("pedidoHash" ~ '^[a-f0-9]{64}$'),
  descricao varchar(160) NOT NULL CHECK (char_length(btrim(descricao)) >= 1),
  "favorecidoNome" varchar(120) NOT NULL CHECK (char_length(btrim("favorecidoNome")) >= 1),
  "valorCentavos" integer NOT NULL CHECK ("valorCentavos" BETWEEN 1 AND 999999999),
  vencimento date NOT NULL,
  "criadoEm" timestamptz(3) NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (id, "clinicaId"),
  UNIQUE ("clinicaId", "autorId", "chavePedido")
);

CREATE TABLE "LiquidacaoDespesa" (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "despesaId" uuid NOT NULL,
  "clinicaId" uuid NOT NULL,
  "autorId" uuid NOT NULL,
  "chavePedido" uuid NOT NULL,
  "pedidoHash" char(64) NOT NULL CHECK ("pedidoHash" ~ '^[a-f0-9]{64}$'),
  metodo varchar(16) NOT NULL CHECK (metodo IN ('dinheiro', 'pix', 'cartao', 'transferencia', 'boleto')),
  "liquidadoEm" timestamptz(3) NOT NULL,
  "criadoEm" timestamptz(3) NOT NULL DEFAULT clock_timestamp(),
  UNIQUE ("despesaId", "clinicaId"),
  FOREIGN KEY ("despesaId", "clinicaId") REFERENCES "Despesa"(id, "clinicaId") ON DELETE RESTRICT,
  UNIQUE ("clinicaId", "autorId", "chavePedido")
);

CREATE INDEX "Despesa_clinica_vencimento_idx" ON "Despesa" ("clinicaId", vencimento, id);
CREATE INDEX "LiquidacaoDespesa_clinica_liquidado_idx" ON "LiquidacaoDespesa" ("clinicaId", "liquidadoEm", id);

ALTER TABLE "EventoFinanceiro" DROP CONSTRAINT "EventoFinanceiro_recurso_check";
ALTER TABLE "EventoFinanceiro" ADD CONSTRAINT "EventoFinanceiro_recurso_check" CHECK (
  recurso IN ('regra_preco','snapshot_preco','cobranca','pagamento','estorno_pagamento','pacote',
  'mensalidade','competencia_mensalidade','origem_sessao','ajuste_origem_mensal','compensacao_mensal',
  'ajuste_origem_avulsa','compensacao_avulsa','aprovar_cancel_avulsa','cancelamento_avulsa',
  'aprov_cancel_recebida','cancel_avulsa_recebida','processamento_sessao','politica_faturamento',
  'despesa','liquidacao_despesa')
);

CREATE FUNCTION proteger_registro_despesa() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP <> 'INSERT' THEN RAISE EXCEPTION 'Registro de despesa imutavel'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('recebiveis:' || NEW."clinicaId"::text, 0));
  IF NOT EXISTS (
    SELECT 1 FROM "Usuario" u
    JOIN "Clinica" c ON c.id=u."clinicaId" AND c.ativa
    JOIN "UsuarioPerfil" up ON up."usuarioId"=u.id
    JOIN "Perfil" p ON p.id=up."perfilId" AND p.codigo IN ('admin', 'financeiro')
    WHERE u.id=NEW."autorId" AND u."clinicaId"=NEW."clinicaId" AND u.ativo AND u."desativadoEm" IS NULL
  ) THEN RAISE EXCEPTION 'Autor de despesa sem permissao'; END IF;
  IF TG_TABLE_NAME = 'LiquidacaoDespesa' THEN
    IF NEW."liquidadoEm" > clock_timestamp() THEN RAISE EXCEPTION 'Liquidacao futura'; END IF;
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER "Despesa_proteger" BEFORE INSERT OR UPDATE OR DELETE ON "Despesa"
FOR EACH ROW EXECUTE FUNCTION proteger_registro_despesa();
CREATE TRIGGER "LiquidacaoDespesa_proteger" BEFORE INSERT OR UPDATE OR DELETE ON "LiquidacaoDespesa"
FOR EACH ROW EXECUTE FUNCTION proteger_registro_despesa();

CREATE FUNCTION auditar_registro_despesa() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE recurso_esperado text := CASE WHEN TG_TABLE_NAME = 'Despesa' THEN 'despesa' ELSE 'liquidacao_despesa' END;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM "EventoFinanceiro" e
    WHERE e.recurso=recurso_esperado AND e.acao='criar' AND e."registroId"=NEW.id
      AND e."clinicaId"=NEW."clinicaId" AND e."atorId"=NEW."autorId" AND e."correlacaoId"=NEW."chavePedido"
      AND e.xmin::text=(txid_current()%4294967296)::text
  ) THEN RAISE EXCEPTION 'Despesa ou liquidacao exige auditoria nova na transacao'; END IF;
  RETURN NEW;
END $$;

CREATE CONSTRAINT TRIGGER "Despesa_auditoria" AFTER INSERT ON "Despesa"
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION auditar_registro_despesa();
CREATE CONSTRAINT TRIGGER "LiquidacaoDespesa_auditoria" AFTER INSERT ON "LiquidacaoDespesa"
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION auditar_registro_despesa();
