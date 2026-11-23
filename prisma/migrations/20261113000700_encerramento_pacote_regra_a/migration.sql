-- Regra A: encerramento, compensação e reversões atômicas; sem transferência externa.
CREATE TABLE "EncerramentoPacoteRegraA" (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), "clinicaId" uuid NOT NULL REFERENCES "Clinica"(id),
 "pacoteId" uuid NOT NULL UNIQUE REFERENCES "Pacote"(id), "cobrancaId" uuid NOT NULL UNIQUE REFERENCES "Cobranca"(id),
 "autorId" uuid NOT NULL REFERENCES "Usuario"(id), "chavePedido" uuid NOT NULL,
 "pedidoHash" char(64) NOT NULL CHECK("pedidoHash" ~ '^[a-f0-9]{64}$'),
 "fonteHash" char(64) NOT NULL CHECK("fonteHash" ~ '^[a-f0-9]{64}$'),
 politica text NOT NULL DEFAULT 'encerrar_nao_utilizadas_v1' CHECK(politica='encerrar_nao_utilizadas_v1'),
 "unidadesUtilizadas" integer NOT NULL CHECK("unidadesUtilizadas">=0),
 "unidadesEncerradas" integer NOT NULL CHECK("unidadesEncerradas">0),
 "precoUnitarioCentavos" integer NOT NULL CHECK("precoUnitarioCentavos">0),
 "creditoCentavos" integer NOT NULL CHECK("creditoCentavos">0),
 "sequenciaRazao" integer NOT NULL CHECK("sequenciaRazao">0),
 plano jsonb NOT NULL CHECK(jsonb_typeof(plano)='array'),
 "emissaoTx" bigint NOT NULL DEFAULT txid_current(), "criadoEm" timestamptz(3) NOT NULL DEFAULT clock_timestamp(),
 UNIQUE("clinicaId","autorId","chavePedido")
);
CREATE TABLE "AuditoriaEncerramentoPacote" (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), "encerramentoId" uuid NOT NULL UNIQUE REFERENCES "EncerramentoPacoteRegraA"(id),
 "clinicaId" uuid NOT NULL REFERENCES "Clinica"(id), "atorId" uuid NOT NULL REFERENCES "Usuario"(id),
 "chavePedido" uuid NOT NULL, "emissaoTx" bigint NOT NULL DEFAULT txid_current(),
 "criadoEm" timestamptz(3) NOT NULL DEFAULT clock_timestamp()
);
ALTER TABLE "ExecucaoReversaoCompartilhada" ALTER COLUMN "propostaId" DROP NOT NULL;
ALTER TABLE "ExecucaoReversaoCompartilhada" ADD COLUMN "encerramentoPacoteId" uuid REFERENCES "EncerramentoPacoteRegraA"(id);
ALTER TABLE "ExecucaoReversaoCompartilhada" ADD CONSTRAINT "ExecucaoReversao_origem" CHECK (("propostaId" IS NULL) <> ("encerramentoPacoteId" IS NULL));
CREATE UNIQUE INDEX "ExecucaoReversao_encerramento_pagamento" ON "ExecucaoReversaoCompartilhada"("encerramentoPacoteId","pagamentoId");
CREATE FUNCTION obrigacao_liquida_cobranca(cob uuid) RETURNS bigint LANGUAGE sql STABLE AS $$
 SELECT c."liquidoCentavos"::bigint-COALESCE(e."creditoCentavos",0) FROM "Cobranca" c
 LEFT JOIN "EncerramentoPacoteRegraA" e ON e."cobrancaId"=c.id AND e."clinicaId"=c."clinicaId" WHERE c.id=cob;
$$;
CREATE FUNCTION proteger_encerramento_pacote() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE p record; c record; usados integer; reservas integer; seq integer; preco bigint; recebido bigint;
BEGIN
 IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'Encerramento imutavel'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('recebiveis:'||NEW."clinicaId"::text,0));
 IF NEW."emissaoTx"<>txid_current() OR NOT admin_correcao_avulsa(NEW."autorId",NEW."clinicaId") THEN RAISE EXCEPTION 'Admin atual e transacao obrigatorios'; END IF;
 SELECT pc.*,i."cobrancaId",i."snapshotPrecoId",i.quantidade AS iq,i."valorCentavos" AS valor INTO p FROM "Pacote" pc JOIN "ItemCobranca" i ON i.id=pc."itemCobrancaId" WHERE pc.id=NEW."pacoteId" AND pc."clinicaId"=NEW."clinicaId";
 SELECT * INTO c FROM "Cobranca" WHERE id=NEW."cobrancaId" AND "clinicaId"=NEW."clinicaId";
 SELECT (conteudo->>'valorCentavos')::bigint INTO preco FROM "SnapshotPreco" WHERE id=p."snapshotPrecoId" AND "clinicaId"=NEW."clinicaId";
 IF p.id IS NULL OR c.id IS NULL OR p."cobrancaId"<>c.id OR p.quantidade<>p.iq OR preco IS NULL
 OR p.valor<>preco*p.quantidade OR c."brutoCentavos"<>p.valor OR c."descontoCentavos"<>0 OR c."liquidoCentavos"<>c."brutoCentavos"
 OR NEW."precoUnitarioCentavos"<>preco OR (SELECT count(*) FROM "ItemCobranca" WHERE "cobrancaId"=c.id)<>1
 OR EXISTS(SELECT 1 FROM "CancelamentoCobranca" WHERE "cobrancaId"=c.id)
 OR NOT EXISTS(SELECT 1 FROM "MovimentoPacote" WHERE "pacoteId"=p.id AND tipo='credito')
 OR EXISTS(SELECT 1 FROM "MovimentoPacote" WHERE "pacoteId"=p.id AND tipo='cancelamento') THEN RAISE EXCEPTION 'Venda nao elegivel'; END IF;
 SELECT count(*) FILTER(WHERE tipo='consumo'),count(*) FILTER(WHERE tipo='reserva') INTO usados,reservas
 FROM (SELECT DISTINCT ON ("sessaoId") tipo FROM "MovimentoPacote" WHERE "pacoteId"=p.id AND "sessaoId" IS NOT NULL ORDER BY "sessaoId",sequencia DESC) m;
 SELECT max(sequencia) INTO seq FROM "MovimentoPacote" WHERE "pacoteId"=p.id;
 SELECT COALESCE(sum(recebido_liquido_alocacao(a.id)),0) INTO recebido FROM "AlocacaoPagamento" a WHERE a."cobrancaId"=c.id;
 IF reservas<>0 OR NEW."unidadesUtilizadas"<>usados OR NEW."unidadesEncerradas"<>p.quantidade-usados
 OR NEW."creditoCentavos"<>preco*NEW."unidadesEncerradas" OR NEW."sequenciaRazao"<>seq OR recebido<>c."liquidoCentavos"
 OR jsonb_array_length(NEW.plano)=0 OR (SELECT sum((i->>'valorCentavos')::bigint) FROM jsonb_array_elements(NEW.plano) i) IS DISTINCT FROM NEW."creditoCentavos"::bigint
 OR jsonb_array_length(NEW.plano)<>(SELECT count(DISTINCT i->>'alocacaoId') FROM jsonb_array_elements(NEW.plano) i)
 OR EXISTS(SELECT 1 FROM jsonb_array_elements(NEW.plano) i WHERE NOT EXISTS(SELECT 1 FROM "AlocacaoPagamento" a JOIN "Pagamento" pg ON pg.id=a."pagamentoId" WHERE a.id=(i->>'alocacaoId')::uuid AND a."cobrancaId"=c.id AND a."pagamentoId"=(i->>'pagamentoId')::uuid AND pg."clinicaId"=NEW."clinicaId" AND i->>'cobrancaId'=c.id::text AND (i->>'valorCentavos')::bigint BETWEEN 1 AND recebido_liquido_alocacao(a.id)))
 THEN RAISE EXCEPTION 'Saldo, fonte ou plano de encerramento divergente'; END IF;
 NEW."criadoEm"=clock_timestamp(); RETURN NEW;
END $$;
CREATE TRIGGER "EncerramentoPacote_proteger" BEFORE INSERT OR UPDATE OR DELETE ON "EncerramentoPacoteRegraA" FOR EACH ROW EXECUTE FUNCTION proteger_encerramento_pacote();
CREATE TRIGGER "EncerramentoPacote_sem_truncate" BEFORE TRUNCATE ON "EncerramentoPacoteRegraA" FOR EACH STATEMENT EXECUTE FUNCTION impedir_mutacao_trilha();
CREATE FUNCTION bloquear_movimento_pacote_encerrado() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('recebiveis:'||NEW."clinicaId"::text,0));
 IF EXISTS(SELECT 1 FROM "EncerramentoPacoteRegraA" WHERE "pacoteId"=NEW."pacoteId") THEN RAISE EXCEPTION 'Pacote encerrado: unidades indisponiveis'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER "MovimentoPacote_encerramento" BEFORE INSERT ON "MovimentoPacote" FOR EACH ROW EXECUTE FUNCTION bloquear_movimento_pacote_encerrado();
CREATE FUNCTION proteger_auditoria_encerramento() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'Auditoria imutavel'; END IF;
 IF NOT EXISTS(SELECT 1 FROM "EncerramentoPacoteRegraA" e WHERE e.id=NEW."encerramentoId" AND (e."clinicaId",e."autorId",e."chavePedido",e."emissaoTx")=(NEW."clinicaId",NEW."atorId",NEW."chavePedido",NEW."emissaoTx") AND e."emissaoTx"=txid_current()) THEN RAISE EXCEPTION 'Auditoria divergente'; END IF;
 NEW."criadoEm"=clock_timestamp(); RETURN NEW;
END $$;
CREATE TRIGGER "AuditoriaEncerramento_proteger" BEFORE INSERT OR UPDATE OR DELETE ON "AuditoriaEncerramentoPacote" FOR EACH ROW EXECUTE FUNCTION proteger_auditoria_encerramento();
CREATE TRIGGER "AuditoriaEncerramento_sem_truncate" BEFORE TRUNCATE ON "AuditoriaEncerramentoPacote" FOR EACH STATEMENT EXECUTE FUNCTION impedir_mutacao_trilha();
CREATE FUNCTION conferir_encerramento_completo() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM "AuditoriaEncerramentoPacote" a WHERE a."encerramentoId"=NEW.id AND a."emissaoTx"=NEW."emissaoTx")
 OR (SELECT COALESCE(sum(r."valorCentavos"),0) FROM "ReversaoAlocacaoPagamento" r JOIN "ExecucaoReversaoCompartilhada" x ON x.id=r."execucaoId" WHERE x."encerramentoPacoteId"=NEW.id)<>NEW."creditoCentavos"
 THEN RAISE EXCEPTION 'Encerramento exige auditoria e ressarcimento atomico'; END IF;
 RETURN NEW;
END $$;
CREATE CONSTRAINT TRIGGER "EncerramentoPacote_completo" AFTER INSERT ON "EncerramentoPacoteRegraA" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION conferir_encerramento_completo();
REVOKE ALL ON "EncerramentoPacoteRegraA","AuditoriaEncerramentoPacote" FROM PUBLIC;

CREATE OR REPLACE FUNCTION proteger_execucao_reversao() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE p "PropostaEstornoCompartilhado"; a "AlocacaoPagamento"; x "ExecucaoReversaoCompartilhada";
BEGIN
 IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'Reversao append-only' USING ERRCODE='23514'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('recebiveis:'||NEW."clinicaId"::text,0));
 IF NEW."emissaoTx"<>txid_current() THEN RAISE EXCEPTION 'Transacao divergente'; END IF;
 IF TG_TABLE_NAME='ExecucaoReversaoCompartilhada' AND to_jsonb(NEW)->>'encerramentoPacoteId' IS NOT NULL THEN
  IF NOT EXISTS(SELECT 1 FROM "EncerramentoPacoteRegraA" e WHERE e.id=NEW."encerramentoPacoteId" AND e."clinicaId"=NEW."clinicaId" AND e."autorId"=NEW."autorId" AND e."emissaoTx"=txid_current() AND admin_correcao_avulsa(e."autorId",e."clinicaId") AND NEW."totalCentavos"=(SELECT sum((i->>'valorCentavos')::bigint) FROM jsonb_array_elements(e.plano) i WHERE i->>'pagamentoId'=NEW."pagamentoId"::text))
  OR NEW."propostaId" IS NOT NULL OR NEW."aprovacaoRessarcimentoId" IS NOT NULL OR NEW."fonteAtualHash" IS DISTINCT FROM assinatura_execucao_reversao(NEW."clinicaId",NEW."pagamentoId") THEN RAISE EXCEPTION 'Execucao de encerramento divergente'; END IF;
 ELSIF TG_TABLE_NAME='ExecucaoReversaoCompartilhada' THEN
  IF NOT admin_correcao_avulsa(NEW."autorId",NEW."clinicaId") THEN RAISE EXCEPTION 'Admin atual obrigatorio'; END IF;
  SELECT * INTO p FROM "PropostaEstornoCompartilhado" WHERE id=NEW."propostaId" AND "clinicaId"=NEW."clinicaId";
  IF p.id IS NULL OR p.versao<>2 OR p.estado<>'aprovado' OR NOT admin_correcao_avulsa(p."autorId",NEW."clinicaId")
   OR p."pagamentoId"<>NEW."pagamentoId" OR p."fonteExecucaoHash" IS NULL
   OR p."fonteExecucaoHash" IS DISTINCT FROM NEW."fonteAtualHash"
   OR NEW."fonteAtualHash" IS DISTINCT FROM assinatura_execucao_reversao(NEW."clinicaId",NEW."pagamentoId")
   OR NEW."totalCentavos" IS DISTINCT FROM (p.plano->>'totalCentavos')::integer
   OR EXISTS(SELECT 1 FROM "EstornoPagamento" WHERE "pagamentoId"=NEW."pagamentoId")
   THEN RAISE EXCEPTION 'Proposta ou fonte nao executavel'; END IF;
  IF EXISTS(SELECT 1 FROM jsonb_array_elements(p.plano->'itens') i JOIN "ItemCobranca" ic ON ic."cobrancaId"=(i->>'cobrancaId')::uuid JOIN "Pacote" pc ON pc."itemCobrancaId"=ic.id)
   AND NOT escopo_comercial_reversao_pacote(NEW."clinicaId",NEW."aprovacaoRessarcimentoId",NEW."propostaId") THEN RAISE EXCEPTION 'Politica comercial verificavel obrigatoria'; END IF;
 ELSIF TG_TABLE_NAME='ReversaoAlocacaoPagamento' THEN
  SELECT * INTO x FROM "ExecucaoReversaoCompartilhada" WHERE id=NEW."execucaoId" AND "clinicaId"=NEW."clinicaId" AND "emissaoTx"=txid_current();
  SELECT * INTO a FROM "AlocacaoPagamento" WHERE id=NEW."alocacaoId";
  IF x.id IS NULL OR a.id IS NULL OR a."pagamentoId"<>x."pagamentoId" OR NEW."pagamentoId"<>x."pagamentoId" OR NEW."cobrancaId"<>a."cobrancaId"
   OR NOT EXISTS(SELECT 1 FROM "Cobranca" c WHERE c.id=a."cobrancaId" AND c."clinicaId"=NEW."clinicaId")
   OR EXISTS(SELECT 1 FROM "EstornoPagamento" WHERE "pagamentoId"=NEW."pagamentoId")
   OR NEW."valorCentavos">recebido_liquido_alocacao(a.id)
   OR NOT (EXISTS(SELECT 1 FROM "PropostaEstornoCompartilhado" pp CROSS JOIN LATERAL jsonb_array_elements(pp.plano->'itens') i WHERE pp.id=x."propostaId" AND i->>'alocacaoId'=a.id::text AND (i->>'valorCentavos')::integer=NEW."valorCentavos")
   OR EXISTS(SELECT 1 FROM "EncerramentoPacoteRegraA" e CROSS JOIN LATERAL jsonb_array_elements(e.plano) i WHERE e.id=x."encerramentoPacoteId" AND e."emissaoTx"=txid_current() AND i->>'alocacaoId'=a.id::text AND i->>'pagamentoId'=NEW."pagamentoId"::text AND (i->>'valorCentavos')::integer=NEW."valorCentavos"))
   THEN RAISE EXCEPTION 'Limite ou origem da reversao divergente'; END IF;
 ELSE
  SELECT * INTO x FROM "ExecucaoReversaoCompartilhada" WHERE id=NEW."execucaoId";
  IF x.id IS NULL OR (NEW."clinicaId",NEW."atorId",NEW."chavePedido",NEW."emissaoTx") IS DISTINCT FROM (x."clinicaId",x."autorId",x."chavePedido",x."emissaoTx") THEN RAISE EXCEPTION 'Auditoria divergente'; END IF;
 END IF;
 NEW."criadoEm"=clock_timestamp();
 RETURN NEW;
END $$;
CREATE OR REPLACE FUNCTION auditar_execucao_reversao() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE p "PropostaEstornoCompartilhado";
BEGIN
 IF NEW."encerramentoPacoteId" IS NOT NULL THEN
  IF NOT EXISTS(SELECT 1 FROM "AuditoriaExecucaoReversao" a WHERE a."execucaoId"=NEW.id AND a."emissaoTx"=NEW."emissaoTx")
  OR (SELECT sum("valorCentavos") FROM "ReversaoAlocacaoPagamento" WHERE "execucaoId"=NEW.id) IS DISTINCT FROM NEW."totalCentavos"::bigint
  OR (SELECT count(*) FROM "ReversaoAlocacaoPagamento" WHERE "execucaoId"=NEW.id)<>(SELECT count(*) FROM "EncerramentoPacoteRegraA" e CROSS JOIN LATERAL jsonb_array_elements(e.plano) i WHERE e.id=NEW."encerramentoPacoteId" AND i->>'pagamentoId'=NEW."pagamentoId"::text) THEN RAISE EXCEPTION 'Auditoria ou itens incompletos'; END IF;
  RETURN NEW;
 END IF;
 SELECT * INTO p FROM "PropostaEstornoCompartilhado" WHERE id=NEW."propostaId";
 IF NOT EXISTS(SELECT 1 FROM "AuditoriaExecucaoReversao" a WHERE a."execucaoId"=NEW.id AND a."emissaoTx"=txid_current())
 OR (SELECT sum("valorCentavos") FROM "ReversaoAlocacaoPagamento" WHERE "execucaoId"=NEW.id) IS DISTINCT FROM NEW."totalCentavos"::bigint
 OR (SELECT count(*) FROM "ReversaoAlocacaoPagamento" WHERE "execucaoId"=NEW.id)<>jsonb_array_length(p.plano->'itens') THEN RAISE EXCEPTION 'Auditoria ou itens incompletos'; END IF;
 RETURN NEW;
END $$;
CREATE OR REPLACE FUNCTION proteger_razao_recebiveis() RETURNS trigger LANGUAGE plpgsql AS $$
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
 SELECT COALESCE(sum(recebido_liquido_alocacao(a.id)),0) INTO recebido FROM "AlocacaoPagamento" a WHERE a."cobrancaId"=c.id AND NOT EXISTS(SELECT 1 FROM "EstornoPagamento" e WHERE e."pagamentoId"=a."pagamentoId");
 IF TG_TABLE_NAME='CancelamentoCobranca' THEN
   IF recebido<>0 THEN RAISE EXCEPTION 'Estorne recebimentos antes de cancelar'; END IF;
 ELSE
   SELECT COALESCE(sum("valorCentavos"),0) INTO alocado FROM "AlocacaoPagamento" WHERE "pagamentoId"=p.id;
   IF recebido+NEW."valorCentavos">obrigacao_liquida_cobranca(c.id) OR alocado+NEW."valorCentavos">p."valorCentavos" THEN RAISE EXCEPTION 'Alocacao excede saldo ou pagamento'; END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE OR REPLACE FUNCTION montar_composicao_rateio_pacote(clinica uuid, cobranca uuid, politica uuid, decisoes jsonb)
RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE c record; i record; p record; snap record; pol record; d jsonb; u jsonb='[]';
 n integer; preco bigint; comissao bigint; recebido bigint; seq integer; h text; uid uuid;
 vinculo uuid; m record; s record; origem record; referencias uuid[]='{}'; ordens integer[]='{}';
 elegivel boolean; ativos integer; encerrado boolean;
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('recebiveis:'||clinica::text,0));
 SELECT * INTO c FROM "Cobranca" WHERE id=cobranca AND "clinicaId"=clinica;
 IF c.id IS NULL OR EXISTS(SELECT 1 FROM "CancelamentoCobranca" WHERE "cobrancaId"=c.id)
 THEN RAISE EXCEPTION 'Fonte de composicao indisponivel'; END IF;
 IF (SELECT count(*) FROM "ItemCobranca" WHERE "cobrancaId"=c.id)<>1
 THEN RAISE EXCEPTION 'Composicao exige um item de pacote'; END IF;
 SELECT * INTO i FROM "ItemCobranca" WHERE "cobrancaId"=c.id;
 SELECT * INTO p FROM "Pacote" WHERE "itemCobrancaId"=i.id AND "clinicaId"=clinica;
 SELECT * INTO snap FROM "SnapshotPreco" WHERE id=i."snapshotPrecoId" AND "clinicaId"=clinica;
 SELECT * INTO pol FROM "PoliticaRateioRepasse" WHERE "clinicaId"=clinica AND modalidade='pacote' ORDER BY versao DESC LIMIT 1;
 IF p.id IS NULL OR snap.id IS NULL OR pol.id IS DISTINCT FROM politica OR pol.id IS NULL
 OR i."competenciaMensalidadeId" IS NOT NULL OR p.quantidade NOT BETWEEN 1 AND 500
 OR p.quantidade<>i.quantidade OR p."pacienteId"<>c."pacienteId"
 OR snap."profissionalId"<>p."profissionalId" OR snap."servicoId"<>p."servicoId"
 OR snap.conteudo->>'formato' IS DISTINCT FROM '1' OR snap.conteudo->>'moeda' IS DISTINCT FROM 'BRL'
 OR snap.conteudo->>'clinicaId' IS DISTINCT FROM clinica::text
 OR snap.conteudo->>'profissionalId' IS DISTINCT FROM snap."profissionalId"::text
 OR snap.conteudo->>'servicoId' IS DISTINCT FROM snap."servicoId"::text
 OR snap.conteudo->>'regraPrecoId' IS DISTINCT FROM snap."regraPrecoId"::text
 OR jsonb_typeof(snap.conteudo->'valorCentavos') IS DISTINCT FROM 'number'
 OR snap.conteudo->>'valorCentavos' !~ '^[0-9]+$'
 THEN RAISE EXCEPTION 'Contrato ou snapshot de pacote incompativel'; END IF;
 PERFORM (snap.conteudo->>'instante')::timestamptz;
 IF snap.conteudo->>'instante' IS NULL THEN RAISE EXCEPTION 'Instante de snapshot ausente'; END IF;
 encerrado=EXISTS(SELECT 1 FROM "EncerramentoPacoteRegraA" WHERE "pacoteId"=p.id);
 preco=(snap.conteudo->>'valorCentavos')::bigint;
 IF preco NOT BETWEEN 1 AND 999999999 OR i."valorCentavos"<>preco*p.quantidade
 OR c."brutoCentavos"<>i."valorCentavos" OR c."descontoCentavos"<>0 OR c."liquidoCentavos"<>c."brutoCentavos"
 THEN RAISE EXCEPTION 'Totais de pacote incompativeis'; END IF;
 IF snap.conteudo->'repasse'->>'tipo'='fixo'
 AND jsonb_typeof(snap.conteudo->'repasse'->'valorCentavos')='number'
 AND snap.conteudo->'repasse'->>'valorCentavos' ~ '^[0-9]+$'
 THEN comissao=(snap.conteudo->'repasse'->>'valorCentavos')::bigint;
 ELSIF snap.conteudo->'repasse'->>'tipo'='percentual'
 AND jsonb_typeof(snap.conteudo->'repasse'->'pontosBase')='number'
 AND snap.conteudo->'repasse'->>'pontosBase' ~ '^[0-9]+$'
 AND (snap.conteudo->'repasse'->>'pontosBase')::bigint BETWEEN 0 AND 10000
 THEN comissao=(preco*(snap.conteudo->'repasse'->>'pontosBase')::bigint+5000)/10000;
 ELSE RAISE EXCEPTION 'Regra de comissao incompativel'; END IF;
 IF comissao NOT BETWEEN 0 AND preco THEN RAISE EXCEPTION 'Comissao excede a unidade'; END IF;
 SELECT COALESCE(sum(recebido_liquido_alocacao(a.id)),0) INTO recebido FROM "AlocacaoPagamento" a
 JOIN "Pagamento" pg ON pg.id=a."pagamentoId" AND pg."clinicaId"=clinica
 WHERE a."cobrancaId"=c.id AND NOT EXISTS(SELECT 1 FROM "EstornoPagamento" e WHERE e."pagamentoId"=pg.id AND e."clinicaId"=clinica);
 IF recebido NOT BETWEEN 0 AND c."liquidoCentavos" THEN RAISE EXCEPTION 'Recebimento incompativel'; END IF;
 IF jsonb_typeof(decisoes) IS DISTINCT FROM 'array' OR jsonb_array_length(decisoes)<>p.quantidade
 THEN RAISE EXCEPTION 'Composicao incompleta'; END IF;
 FOR d IN SELECT value FROM jsonb_array_elements(decisoes) LOOP
  IF jsonb_typeof(d) IS DISTINCT FROM 'object' OR jsonb_typeof(d->'ordem') IS DISTINCT FROM 'number'
  OR d->>'ordem' !~ '^[0-9]+$' OR jsonb_typeof(d->'elegivel') IS DISTINCT FROM 'boolean'
  OR NOT(d ? 'vinculoId') THEN RAISE EXCEPTION 'Decisao de unidade invalida'; END IF;
  n=(d->>'ordem')::integer; elegivel=(d->>'elegivel')::boolean;
  vinculo=(d->>'vinculoId')::uuid;
  IF n NOT BETWEEN 1 AND p.quantidade OR n=ANY(ordens)
  OR (vinculo IS NOT NULL AND vinculo=ANY(referencias))
  OR d<>jsonb_build_object('ordem',n,'vinculoId',vinculo,'elegivel',elegivel)
  THEN RAISE EXCEPTION 'Decisao duplicada ou invalida'; END IF;
  ordens=array_append(ordens,n);
  h=encode(sha256(convert_to('am:rateio:pacote:'||p.id::text||':'||n::text,'UTF8')),'hex');
  uid=(substr(h,1,8)||'-'||substr(h,9,4)||'-8'||substr(h,14,3)||'-8'||substr(h,18,3)||'-'||substr(h,21,12))::uuid;
  IF vinculo IS NULL THEN
   IF elegivel THEN RAISE EXCEPTION 'Unidade sem vinculo nao e elegivel'; END IF;
   u=u||jsonb_build_array(jsonb_build_object('id',uid,'ordem',n,'vinculoId',NULL,'sessaoId',NULL,'versaoSessao',NULL,'profissionalId',NULL,'baseCentavos',CASE WHEN encerrado THEN 0 ELSE preco END,'comissaoCentavos',CASE WHEN encerrado THEN 0 ELSE comissao END,'elegivel',false));
  ELSE
   referencias=array_append(referencias,vinculo);
   SELECT * INTO m FROM "MovimentoPacote" WHERE id=vinculo AND "pacoteId"=p.id AND "clinicaId"=clinica AND tipo IN('reserva','consumo');
   IF m.id IS NULL OR EXISTS(SELECT 1 FROM "MovimentoPacote" posterior WHERE posterior."pacoteId"=p.id AND posterior."sessaoId"=m."sessaoId" AND posterior.sequencia>m.sequencia)
   THEN RAISE EXCEPTION 'Vinculo de pacote desatualizado'; END IF;
   SELECT * INTO s FROM "Sessao" WHERE id=m."sessaoId" AND "clinicaId"=clinica;
   SELECT * INTO origem FROM "OrigemFaturamentoSessao" WHERE "sessaoId"=m."sessaoId" AND "clinicaId"=clinica;
   IF s.id IS NULL OR s."pacienteId"<>p."pacienteId" OR s."servicoId"<>p."servicoId" OR s."profissionalId"<>p."profissionalId"
   OR (m.tipo='consumo' AND (origem.tipo IS DISTINCT FROM 'pacote' OR origem."pacoteId" IS DISTINCT FROM p.id OR origem."consumoId" IS DISTINCT FROM m.id OR origem."versaoSessao" IS DISTINCT FROM s.versao))
   THEN RAISE EXCEPTION 'Sessao ou origem de pacote exige conferencia'; END IF;
   IF elegivel AND (m.tipo<>'consumo' OR s.status<>'compareceu' OR recebido<>obrigacao_liquida_cobranca(c.id)
     OR NOT EXISTS(SELECT 1 FROM "MovimentoPacote" WHERE "pacoteId"=p.id AND tipo='credito')
     OR EXISTS(SELECT 1 FROM "MovimentoPacote" WHERE "pacoteId"=p.id AND tipo='cancelamento'))
   THEN RAISE EXCEPTION 'Elegibilidade de pacote nao conferida'; END IF;
   u=u||jsonb_build_array(jsonb_build_object('id',uid,'ordem',n,'vinculoId',m.id,'sessaoId',s.id,'versaoSessao',s.versao,'profissionalId',s."profissionalId",'baseCentavos',preco,'comissaoCentavos',comissao,'elegivel',elegivel));
  END IF;
 END LOOP;
 SELECT count(*) INTO ativos FROM "MovimentoPacote" vigente WHERE vigente."pacoteId"=p.id AND vigente."clinicaId"=clinica AND vigente.tipo IN('reserva','consumo') AND NOT EXISTS(SELECT 1 FROM "MovimentoPacote" posterior WHERE posterior."pacoteId"=p.id AND posterior."sessaoId"=vigente."sessaoId" AND posterior.sequencia>vigente.sequencia);
 IF ativos<>cardinality(referencias) THEN RAISE EXCEPTION 'Composicao omite vinculos ativos'; END IF;
 SELECT COALESCE(max(sequencia),0) INTO seq FROM "MovimentoPacote" WHERE "pacoteId"=p.id AND "clinicaId"=clinica;
 SELECT jsonb_agg(value ORDER BY (value->>'ordem')::integer) INTO u FROM jsonb_array_elements(u);
 RETURN jsonb_build_object('formato',1,'modalidade','pacote','metodoRateio','maiores_medias_v1',
 'clinicaId',clinica,'cobrancaId',c.id,'pacoteId',p.id,'politicaId',pol.id,'versaoPolitica',pol.versao,'snapshotPrecoId',snap.id,
 'baseTotalCentavos',obrigacao_liquida_cobranca(c.id),'comissaoTotalCentavos',(SELECT sum((value->>'comissaoCentavos')::bigint) FROM jsonb_array_elements(u)),'recebidoCentavos',recebido,'sequenciaRazao',seq,'unidades',u);
END $$;
CREATE OR REPLACE FUNCTION posicoes_composicao_rateio_pacote(s jsonb) RETURNS jsonb LANGUAGE plpgsql IMMUTABLE AS $$
DECLARE unidades jsonb[]; bases bigint[]='{}'; alocados bigint[]='{}'; n integer; i integer; melhor integer;
 total bigint; recebido bigint; restante bigint; u jsonb; direito bigint; saida jsonb='[]';
BEGIN
 IF s IS NULL THEN RETURN '[]'::jsonb; END IF;
 SELECT array_agg(value ORDER BY (value->>'id')::uuid) INTO unidades FROM jsonb_array_elements(s->'unidades');
 n=cardinality(unidades); total=(s->>'baseTotalCentavos')::bigint; recebido=(s->>'recebidoCentavos')::bigint;
 IF n IS NULL OR n NOT BETWEEN 1 AND 1000 OR total<0 OR recebido NOT BETWEEN 0 AND total THEN RAISE EXCEPTION 'Composicao mensal de apuracao invalida'; END IF;
 restante=recebido;
 FOR i IN 1..n LOOP
  bases[i]=(unidades[i]->>'baseCentavos')::bigint;
  alocados[i]=CASE WHEN total=0 THEN 0 ELSE (recebido*bases[i])/total END; restante=restante-alocados[i];
 END LOOP;
 IF restante NOT BETWEEN 0 AND n-1 THEN RAISE EXCEPTION 'Bases mensais nao conservadas'; END IF;
 WHILE restante>0 LOOP
  melhor=0;
  FOR i IN 1..n LOOP
   IF alocados[i]<bases[i] AND (melhor=0 OR bases[i]*(alocados[melhor]+1)>bases[melhor]*(alocados[i]+1)) THEN melhor=i; END IF;
  END LOOP;
  IF melhor=0 THEN RAISE EXCEPTION 'Rateio mensal sem candidato'; END IF;
  alocados[melhor]=alocados[melhor]+1; restante=restante-1;
 END LOOP;
 FOR i IN 1..n LOOP
  u=unidades[i]; direito=0;
  IF (u->>'elegivel')::boolean AND u->>'profissionalId' IS NOT NULL AND bases[i]>0
  THEN direito=(2*(u->>'comissaoCentavos')::bigint*alocados[i]+bases[i])/(2*bases[i]); END IF;
  saida=saida||jsonb_build_array(jsonb_build_object('unidadeId',u->>'id','profissionalId',u->>'profissionalId','direitoCentavos',direito));
 END LOOP;
 RETURN saida;
END $$;
