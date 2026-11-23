CREATE TABLE "CaixaDiario" (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "clinicaId" uuid NOT NULL REFERENCES "Clinica"(id) ON DELETE RESTRICT,
  "autorId" uuid NOT NULL,
  data date NOT NULL,
  "fusoHorario" varchar(64) NOT NULL,
  "saldoInicialCentavos" integer NOT NULL CHECK ("saldoInicialCentavos" BETWEEN 0 AND 999999999),
  "chavePedido" uuid NOT NULL,
  "pedidoHash" char(64) NOT NULL CHECK ("pedidoHash" ~ '^[a-f0-9]{64}$'),
  "criadoEm" timestamptz(3) NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (id, "clinicaId"),
  UNIQUE ("clinicaId", data),
  UNIQUE ("clinicaId", "autorId", "chavePedido")
);
CREATE TABLE "FechamentoCaixa" (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "caixaId" uuid NOT NULL,
  "clinicaId" uuid NOT NULL,
  "autorId" uuid NOT NULL,
  "chavePedido" uuid NOT NULL,
  "pedidoHash" char(64) NOT NULL CHECK ("pedidoHash" ~ '^[a-f0-9]{64}$'),
  "assinaturaConferida" char(64) NOT NULL CHECK ("assinaturaConferida" ~ '^[a-f0-9]{64}$'),
  "recebidoCentavos" bigint NOT NULL CHECK ("recebidoCentavos" >= 0),
  "despesasCentavos" bigint NOT NULL CHECK ("despesasCentavos" >= 0),
  "devolvidoCentavos" bigint NOT NULL CHECK ("devolvidoCentavos" >= 0),
  "esperadoCentavos" bigint NOT NULL,
  "contadoCentavos" integer NOT NULL CHECK ("contadoCentavos" BETWEEN 0 AND 999999999),
  "diferencaCentavos" bigint NOT NULL,
  "motivoDiferenca" varchar(500),
  "estornosConferidos" jsonb NOT NULL CHECK (jsonb_typeof("estornosConferidos")='array'),
  "criadoEm" timestamptz(3) NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY ("caixaId", "clinicaId") REFERENCES "CaixaDiario"(id, "clinicaId") ON DELETE RESTRICT,
  UNIQUE ("caixaId", "clinicaId"),
  UNIQUE ("clinicaId", "autorId", "chavePedido"),
  CHECK ("diferencaCentavos" = "contadoCentavos" - "esperadoCentavos"),
  CHECK ("diferencaCentavos" = 0 OR char_length(btrim(COALESCE("motivoDiferenca", ''))) > 0)
);

CREATE FUNCTION movimentos_caixa_diario(cid uuid, dia date, fuso text)
RETURNS TABLE (recebido bigint, despesas bigint, assinatura text, estornos jsonb)
LANGUAGE sql STABLE AS $$
  WITH entradas AS (
    SELECT p.id, p."valorCentavos" valor FROM "Pagamento" p
    WHERE p."clinicaId"=cid AND p.metodo='dinheiro' AND (p."recebidoEm" AT TIME ZONE fuso)::date=dia
  ), saidas AS (
    SELECT l.id, d."valorCentavos" valor FROM "LiquidacaoDespesa" l
    JOIN "Despesa" d ON (d.id,d."clinicaId")=(l."despesaId",l."clinicaId")
    WHERE l."clinicaId"=cid AND l.metodo='dinheiro' AND (l."liquidadoEm" AT TIME ZONE fuso)::date=dia
  ), devolucoes AS (
    SELECT e.id, p."valorCentavos" valor, e.motivo FROM "EstornoPagamento" e
    JOIN "Pagamento" p ON p.id=e."pagamentoId" AND p."clinicaId"=e."clinicaId"
    WHERE e."clinicaId"=cid AND p.metodo='dinheiro' AND (e."criadoEm" AT TIME ZONE fuso)::date=dia
  ), fontes AS (
    SELECT 'p:'||id::text fonte FROM entradas UNION ALL
    SELECT 'd:'||id::text FROM saidas UNION ALL
    SELECT 'e:'||id::text FROM devolucoes
  )
  SELECT COALESCE((SELECT sum(valor) FROM entradas),0)::bigint,
    COALESCE((SELECT sum(valor) FROM saidas),0)::bigint,
    encode(sha256(convert_to(cid::text||'|'||dia::text||'|'||fuso||'|'||COALESCE((SELECT string_agg(fonte,',' ORDER BY fonte) FROM fontes),''),'UTF8')),'hex'),
    COALESCE((SELECT jsonb_agg(jsonb_build_object('estornoId',id,'valorCentavos',valor,'motivo',motivo) ORDER BY id) FROM devolucoes),'[]'::jsonb)
$$;

ALTER TABLE "EventoFinanceiro" DROP CONSTRAINT "EventoFinanceiro_recurso_check";
ALTER TABLE "EventoFinanceiro" ADD CONSTRAINT "EventoFinanceiro_recurso_check" CHECK (
  recurso IN ('regra_preco','snapshot_preco','cobranca','pagamento','estorno_pagamento','pacote',
  'mensalidade','competencia_mensalidade','origem_sessao','ajuste_origem_mensal','compensacao_mensal',
  'ajuste_origem_avulsa','compensacao_avulsa','aprovar_cancel_avulsa','cancelamento_avulsa',
  'aprov_cancel_recebida','cancel_avulsa_recebida','processamento_sessao','politica_faturamento',
  'despesa','liquidacao_despesa','caixa_diario','fechamento_caixa')
);

CREATE FUNCTION proteger_caixa_diario() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE caixa "CaixaDiario"%ROWTYPE; mov record; devolvido bigint; esperado bigint;
BEGIN
  IF TG_OP <> 'INSERT' THEN RAISE EXCEPTION 'Registro de caixa imutavel'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('recebiveis:'||NEW."clinicaId"::text,0));
  IF NOT EXISTS (
    SELECT 1 FROM "Usuario" u JOIN "Clinica" c ON c.id=u."clinicaId" AND c.ativa
    JOIN "UsuarioPerfil" up ON up."usuarioId"=u.id
    JOIN "Perfil" p ON p.id=up."perfilId" AND p.codigo IN ('admin','financeiro')
    WHERE u.id=NEW."autorId" AND u."clinicaId"=NEW."clinicaId" AND u.ativo AND u."desativadoEm" IS NULL
  ) THEN RAISE EXCEPTION 'Autor de caixa sem permissao'; END IF;
  IF TG_TABLE_NAME='CaixaDiario' THEN
    IF NEW."fusoHorario" IS DISTINCT FROM (SELECT "fusoHorario" FROM "Clinica" WHERE id=NEW."clinicaId")
      OR NEW.data > (clock_timestamp() AT TIME ZONE NEW."fusoHorario")::date THEN
      RAISE EXCEPTION 'Data ou fuso de abertura invalido';
    END IF;
    RETURN NEW;
  END IF;
  SELECT * INTO caixa FROM "CaixaDiario" WHERE id=NEW."caixaId" AND "clinicaId"=NEW."clinicaId";
  IF NOT FOUND THEN RAISE EXCEPTION 'Caixa fora do escopo'; END IF;
  SELECT * INTO mov FROM movimentos_caixa_diario(caixa."clinicaId",caixa.data,caixa."fusoHorario");
  IF NEW."assinaturaConferida" IS DISTINCT FROM mov.assinatura THEN RAISE EXCEPTION 'Movimentos de caixa alterados'; END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(NEW."estornosConferidos") item
    WHERE jsonb_typeof(item) <> 'object' OR jsonb_typeof(item->'saiuDoCaixa') IS DISTINCT FROM 'boolean'
      OR (SELECT count(*) FROM jsonb_object_keys(item)) <> 2)
    OR jsonb_array_length(NEW."estornosConferidos") <> jsonb_array_length(mov.estornos)
    OR (SELECT count(DISTINCT item->>'estornoId') FROM jsonb_array_elements(NEW."estornosConferidos") item) <> jsonb_array_length(mov.estornos)
    OR EXISTS (SELECT 1 FROM jsonb_array_elements(NEW."estornosConferidos") item
      WHERE NOT EXISTS(SELECT 1 FROM jsonb_array_elements(mov.estornos) original WHERE original->>'estornoId'=item->>'estornoId'))
  THEN RAISE EXCEPTION 'Confira todos os estornos em dinheiro'; END IF;
  SELECT COALESCE(sum((original->>'valorCentavos')::bigint),0) INTO devolvido
    FROM jsonb_array_elements(mov.estornos) original
    JOIN jsonb_array_elements(NEW."estornosConferidos") item ON item->>'estornoId'=original->>'estornoId'
    WHERE (item->>'saiuDoCaixa')::boolean;
  esperado := caixa."saldoInicialCentavos"::bigint + mov.recebido - mov.despesas - devolvido;
  IF (NEW."recebidoCentavos",NEW."despesasCentavos",NEW."devolvidoCentavos",NEW."esperadoCentavos")
    IS DISTINCT FROM (mov.recebido,mov.despesas,devolvido,esperado)
  THEN RAISE EXCEPTION 'Totais do fechamento divergentes'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "CaixaDiario_proteger" BEFORE INSERT OR UPDATE OR DELETE ON "CaixaDiario"
FOR EACH ROW EXECUTE FUNCTION proteger_caixa_diario();
CREATE TRIGGER "FechamentoCaixa_proteger" BEFORE INSERT OR UPDATE OR DELETE ON "FechamentoCaixa"
FOR EACH ROW EXECUTE FUNCTION proteger_caixa_diario();

CREATE FUNCTION auditar_caixa_diario() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE recurso_esperado text := CASE WHEN TG_TABLE_NAME='CaixaDiario' THEN 'caixa_diario' ELSE 'fechamento_caixa' END;
BEGIN
  IF NOT EXISTS(SELECT 1 FROM "EventoFinanceiro" e WHERE e.recurso=recurso_esperado AND e.acao='criar'
    AND e."registroId"=NEW.id AND e."clinicaId"=NEW."clinicaId" AND e."atorId"=NEW."autorId"
    AND e."correlacaoId"=NEW."chavePedido" AND e.xmin::text=(txid_current()%4294967296)::text)
  THEN RAISE EXCEPTION 'Caixa exige auditoria nova na transacao'; END IF;
  RETURN NEW;
END $$;
CREATE CONSTRAINT TRIGGER "CaixaDiario_auditoria" AFTER INSERT ON "CaixaDiario"
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION auditar_caixa_diario();
CREATE CONSTRAINT TRIGGER "FechamentoCaixa_auditoria" AFTER INSERT ON "FechamentoCaixa"
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION auditar_caixa_diario();
