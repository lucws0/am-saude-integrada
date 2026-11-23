-- Fragmento NOVO; integrar somente pelo slot Confucius. Não executar isoladamente.
CREATE TABLE "ExecucaoReversaoCompartilhada" (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), "clinicaId" uuid NOT NULL REFERENCES "Clinica"(id),
 "propostaId" uuid NOT NULL UNIQUE REFERENCES "PropostaEstornoCompartilhado"(id),
 "pagamentoId" uuid NOT NULL REFERENCES "Pagamento"(id), "autorId" uuid NOT NULL REFERENCES "Usuario"(id),
 "chavePedido" uuid NOT NULL, "pedidoHash" char(64) NOT NULL CHECK("pedidoHash" ~ '^[a-f0-9]{64}$'),
 "fonteAtualHash" char(64) NOT NULL CHECK("fonteAtualHash" ~ '^[a-f0-9]{64}$'),
 "totalCentavos" integer NOT NULL CHECK("totalCentavos">0),
 "aprovacaoRessarcimentoId" uuid REFERENCES "AprovacaoRessarcimentoPacote"(id),
 "emissaoTx" bigint NOT NULL DEFAULT txid_current(), "criadoEm" timestamptz(3) NOT NULL DEFAULT clock_timestamp(),
 UNIQUE("clinicaId","autorId","chavePedido")
);
CREATE TABLE "ReversaoAlocacaoPagamento" (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), "execucaoId" uuid NOT NULL REFERENCES "ExecucaoReversaoCompartilhada"(id),
 "clinicaId" uuid NOT NULL REFERENCES "Clinica"(id), "pagamentoId" uuid NOT NULL REFERENCES "Pagamento"(id),
 "alocacaoId" uuid NOT NULL REFERENCES "AlocacaoPagamento"(id), "cobrancaId" uuid NOT NULL REFERENCES "Cobranca"(id),
 "valorCentavos" integer NOT NULL CHECK("valorCentavos">0),
 "emissaoTx" bigint NOT NULL DEFAULT txid_current(), "criadoEm" timestamptz(3) NOT NULL DEFAULT clock_timestamp(),
 UNIQUE("execucaoId","alocacaoId")
);
CREATE INDEX "ReversaoAlocacaoPagamento_origem_idx" ON "ReversaoAlocacaoPagamento"("alocacaoId");
CREATE INDEX "ReversaoAlocacaoPagamento_pagamento_idx" ON "ReversaoAlocacaoPagamento"("clinicaId","pagamentoId");
CREATE TABLE "AuditoriaExecucaoReversao" (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), "execucaoId" uuid NOT NULL UNIQUE REFERENCES "ExecucaoReversaoCompartilhada"(id),
 "clinicaId" uuid NOT NULL REFERENCES "Clinica"(id), "atorId" uuid NOT NULL REFERENCES "Usuario"(id), "chavePedido" uuid NOT NULL,
 "emissaoTx" bigint NOT NULL DEFAULT txid_current(), "criadoEm" timestamptz(3) NOT NULL DEFAULT clock_timestamp()
);
CREATE FUNCTION recebido_liquido_alocacao(aid uuid) RETURNS bigint LANGUAGE sql STABLE AS $$
 SELECT CASE WHEN EXISTS(SELECT 1 FROM "EstornoPagamento" e WHERE e."pagamentoId"=a."pagamentoId") THEN 0::bigint
 ELSE a."valorCentavos"::bigint-COALESCE((SELECT sum(r."valorCentavos") FROM "ReversaoAlocacaoPagamento" r WHERE r."alocacaoId"=a.id),0) END
 FROM "AlocacaoPagamento" a WHERE a.id=aid;
$$;
-- Fonte financeira para execução, sem propostas e sem relógio variável.
CREATE FUNCTION assinatura_execucao_reversao(cid uuid,pid uuid) RETURNS text LANGUAGE sql STABLE AS $$
 WITH cobs AS (SELECT c.* FROM "Cobranca" c JOIN "AlocacaoPagamento" a ON a."cobrancaId"=c.id WHERE a."pagamentoId"=pid AND c."clinicaId"=cid),
 itens AS (SELECT i.* FROM "ItemCobranca" i JOIN cobs c ON c.id=i."cobrancaId"),
 pacotes AS (SELECT p.* FROM "Pacote" p JOIN itens i ON i.id=p."itemCobrancaId" WHERE p."clinicaId"=cid)
 SELECT encode(sha256(convert_to(jsonb_build_object(
  'formato',1,'pagamento',(SELECT to_jsonb(p) FROM "Pagamento" p WHERE p.id=pid AND p."clinicaId"=cid),
  'alocacoes',(SELECT jsonb_agg(to_jsonb(a)||jsonb_build_object('liquido',recebido_liquido_alocacao(a.id)) ORDER BY a.id) FROM "AlocacaoPagamento" a WHERE a."pagamentoId"=pid),
  'cobrancas',(SELECT jsonb_agg(to_jsonb(c) ORDER BY c.id) FROM cobs c),
  'cancelamentos',(SELECT jsonb_agg(to_jsonb(x) ORDER BY x.id) FROM "CancelamentoCobranca" x WHERE x."clinicaId"=cid AND x."cobrancaId" IN (SELECT id FROM cobs)),
  'itens',(SELECT jsonb_agg(to_jsonb(i) ORDER BY i.id) FROM itens i),
  'recebimentosRelacionados',(SELECT jsonb_agg(to_jsonb(a)||jsonb_build_object('liquido',recebido_liquido_alocacao(a.id)) ORDER BY a.id) FROM "AlocacaoPagamento" a WHERE a."cobrancaId" IN (SELECT id FROM cobs)),
  'pacotes',(SELECT jsonb_agg(to_jsonb(p) ORDER BY p.id) FROM pacotes p),
  'movimentos',(SELECT jsonb_agg(to_jsonb(m) ORDER BY m.id) FROM "MovimentoPacote" m WHERE m."pacoteId" IN (SELECT id FROM pacotes)),
  'avulsos',(SELECT jsonb_agg(to_jsonb(a) ORDER BY a.id) FROM "ApuracaoRepasse" a WHERE a."clinicaId"=cid AND a."cobrancaId" IN (SELECT id FROM cobs)),
  'pacoteComposicoes',(SELECT jsonb_agg(to_jsonb(a) ORDER BY a.id) FROM "ComposicaoRateioPacote" a WHERE a."clinicaId"=cid AND a."cobrancaId" IN (SELECT id FROM cobs)),
  'pacoteApuracoes',(SELECT jsonb_agg(to_jsonb(a) ORDER BY a.id) FROM "ApuracaoRateioPacote" a WHERE a."clinicaId"=cid AND a."cobrancaId" IN (SELECT id FROM cobs)),
  'mensalComposicoes',(SELECT jsonb_agg(to_jsonb(a) ORDER BY a.id) FROM "ComposicaoRateioMensalidade" a WHERE a."clinicaId"=cid AND a."cobrancaId" IN (SELECT id FROM cobs)),
  'mensalApuracoes',(SELECT jsonb_agg(to_jsonb(a) ORDER BY a.id) FROM "ApuracaoRateioMensalidade" a WHERE a."clinicaId"=cid AND a."cobrancaId" IN (SELECT id FROM cobs)),
  'liquidacoes',(SELECT jsonb_agg(to_jsonb(l) ORDER BY l.id) FROM "LiquidacaoRepasse" l WHERE l."clinicaId"=cid AND EXISTS(SELECT 1 FROM jsonb_array_elements(l.itens) i WHERE i->>'cobrancaId' IN (SELECT id::text FROM cobs))),
  'documentos',(SELECT jsonb_agg(jsonb_build_array(d.id,d."fonteHash",d."originalHash",d."pdfHash") ORDER BY d.id) FROM "DocumentoRecibo" d WHERE d."pagamentoId"=pid AND d."clinicaId"=cid),
  'recibos',(SELECT jsonb_agg(to_jsonb(r) ORDER BY r.id) FROM "ReciboPagamento" r WHERE r."pagamentoId"=pid AND r."clinicaId"=cid)
 )::text,'UTF8')),'hex');
$$;
ALTER TABLE "PropostaEstornoCompartilhado" ADD COLUMN "fonteExecucaoHash" char(64);
CREATE FUNCTION conferir_fonte_execucao_proposta() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE anterior text;
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('recebiveis:'||NEW."clinicaId"::text,0));
 NEW."fonteExecucaoHash"=assinatura_execucao_reversao(NEW."clinicaId",NEW."pagamentoId");
 IF NEW.versao=2 THEN
  SELECT "fonteExecucaoHash" INTO anterior FROM "PropostaEstornoCompartilhado" WHERE id=NEW."anteriorId";
  IF anterior IS NULL OR anterior IS DISTINCT FROM NEW."fonteExecucaoHash" THEN RAISE EXCEPTION 'Fonte SQL alterada desde solicitacao'; END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER "PropostaEstornoCompartilhado_fonte_execucao" BEFORE INSERT ON "PropostaEstornoCompartilhado" FOR EACH ROW EXECUTE FUNCTION conferir_fonte_execucao_proposta();
-- Aprovação preparatória Nash não é aprovação comercial. Esta ponte nega até existir
-- um contrato comercial persistido/verificado, versionado e integrado por Nash/main.
CREATE FUNCTION escopo_comercial_reversao_pacote(cid uuid,aid uuid,proposta uuid) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false; $$;
CREATE FUNCTION proteger_execucao_reversao() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE p "PropostaEstornoCompartilhado"; a "AlocacaoPagamento"; x "ExecucaoReversaoCompartilhada";
BEGIN
 IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'Reversao append-only' USING ERRCODE='23514'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('recebiveis:'||NEW."clinicaId"::text,0));
 IF NEW."emissaoTx"<>txid_current() THEN RAISE EXCEPTION 'Transacao divergente'; END IF;
 IF TG_TABLE_NAME='ExecucaoReversaoCompartilhada' THEN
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
   OR NOT EXISTS(SELECT 1 FROM "PropostaEstornoCompartilhado" pp CROSS JOIN LATERAL jsonb_array_elements(pp.plano->'itens') i WHERE pp.id=x."propostaId" AND i->>'alocacaoId'=a.id::text AND (i->>'valorCentavos')::integer=NEW."valorCentavos")
   THEN RAISE EXCEPTION 'Limite ou origem da reversao divergente'; END IF;
 ELSE
  SELECT * INTO x FROM "ExecucaoReversaoCompartilhada" WHERE id=NEW."execucaoId";
  IF x.id IS NULL OR (NEW."clinicaId",NEW."atorId",NEW."chavePedido",NEW."emissaoTx") IS DISTINCT FROM (x."clinicaId",x."autorId",x."chavePedido",x."emissaoTx") THEN RAISE EXCEPTION 'Auditoria divergente'; END IF;
 END IF;
 NEW."criadoEm"=clock_timestamp();
 RETURN NEW;
END $$;
CREATE TRIGGER "ExecucaoReversaoCompartilhada_proteger" BEFORE INSERT OR UPDATE OR DELETE ON "ExecucaoReversaoCompartilhada" FOR EACH ROW EXECUTE FUNCTION proteger_execucao_reversao();
CREATE TRIGGER "ReversaoAlocacaoPagamento_proteger" BEFORE INSERT OR UPDATE OR DELETE ON "ReversaoAlocacaoPagamento" FOR EACH ROW EXECUTE FUNCTION proteger_execucao_reversao();
CREATE TRIGGER "AuditoriaExecucaoReversao_proteger" BEFORE INSERT OR UPDATE OR DELETE ON "AuditoriaExecucaoReversao" FOR EACH ROW EXECUTE FUNCTION proteger_execucao_reversao();
CREATE TRIGGER "ExecucaoReversaoCompartilhada_sem_truncate" BEFORE TRUNCATE ON "ExecucaoReversaoCompartilhada" FOR EACH STATEMENT EXECUTE FUNCTION impedir_mutacao_trilha();
CREATE TRIGGER "ReversaoAlocacaoPagamento_sem_truncate" BEFORE TRUNCATE ON "ReversaoAlocacaoPagamento" FOR EACH STATEMENT EXECUTE FUNCTION impedir_mutacao_trilha();
CREATE TRIGGER "AuditoriaExecucaoReversao_sem_truncate" BEFORE TRUNCATE ON "AuditoriaExecucaoReversao" FOR EACH STATEMENT EXECUTE FUNCTION impedir_mutacao_trilha();
CREATE FUNCTION auditar_execucao_reversao() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE p "PropostaEstornoCompartilhado";
BEGIN
 SELECT * INTO p FROM "PropostaEstornoCompartilhado" WHERE id=NEW."propostaId";
 IF NOT EXISTS(SELECT 1 FROM "AuditoriaExecucaoReversao" a WHERE a."execucaoId"=NEW.id AND a."emissaoTx"=txid_current())
 OR (SELECT sum("valorCentavos") FROM "ReversaoAlocacaoPagamento" WHERE "execucaoId"=NEW.id) IS DISTINCT FROM NEW."totalCentavos"::bigint
 OR (SELECT count(*) FROM "ReversaoAlocacaoPagamento" WHERE "execucaoId"=NEW.id)<>jsonb_array_length(p.plano->'itens') THEN RAISE EXCEPTION 'Auditoria ou itens incompletos'; END IF;
 RETURN NEW;
END $$;
CREATE CONSTRAINT TRIGGER "ExecucaoReversaoCompartilhada_auditar" AFTER INSERT ON "ExecucaoReversaoCompartilhada" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION auditar_execucao_reversao();
-- Proteção mútua: integral legado nunca é permitido depois de qualquer reversão parcial.
CREATE FUNCTION bloquear_integral_apos_reversao() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('recebiveis:'||NEW."clinicaId"::text,0));
 IF EXISTS(SELECT 1 FROM "ReversaoAlocacaoPagamento" WHERE "pagamentoId"=NEW."pagamentoId") THEN RAISE EXCEPTION 'Pagamento possui reversao por alocacao'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER "EstornoPagamento_reversao_exclusiva" BEFORE INSERT ON "EstornoPagamento" FOR EACH ROW EXECUTE FUNCTION bloquear_integral_apos_reversao();
REVOKE ALL ON "ExecucaoReversaoCompartilhada","ReversaoAlocacaoPagamento","AuditoriaExecucaoReversao" FROM PUBLIC;

-- Substituições de leitores preservam os guards vigentes; nenhum trigger é removido.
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
   IF recebido+NEW."valorCentavos">c."liquidoCentavos" OR alocado+NEW."valorCentavos">p."valorCentavos" THEN RAISE EXCEPTION 'Alocacao excede saldo ou pagamento'; END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE OR REPLACE FUNCTION proteger_credito_pacote() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE p "Pacote"; c "Cobranca"; s "Sessao"; recebido bigint; ultima integer; anterior text; ocupadas integer; dia date; ajuste "AjustePacote"; consumo uuid;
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
  SELECT COALESCE(sum(recebido_liquido_alocacao(a.id)),0) INTO recebido FROM "AlocacaoPagamento" a WHERE a."cobrancaId"=c.id AND NOT EXISTS(SELECT 1 FROM "EstornoPagamento" e WHERE e."pagamentoId"=a."pagamentoId");
  IF recebido<>c."liquidoCentavos" OR EXISTS(SELECT 1 FROM "CancelamentoCobranca" WHERE "cobrancaId"=c.id) THEN RAISE EXCEPTION 'Credito exige quitacao integral'; END IF;
  RETURN NEW;
 END IF;
 IF NOT EXISTS(SELECT 1 FROM "MovimentoPacote" WHERE "pacoteId"=p.id AND tipo='credito') THEN RAISE EXCEPTION 'Pacote sem credito'; END IF;
 SELECT count(*) INTO ocupadas FROM (SELECT DISTINCT ON ("sessaoId") tipo FROM "MovimentoPacote" WHERE "pacoteId"=p.id AND "sessaoId" IS NOT NULL ORDER BY "sessaoId",sequencia DESC) m WHERE tipo IN ('reserva','consumo');
 IF NEW.tipo='cancelamento' THEN
  IF ocupadas>0 OR EXISTS(SELECT 1 FROM "MovimentoPacote" WHERE "pacoteId"=p.id AND tipo='consumo') THEN RAISE EXCEPTION 'Cancelamento exige ausencia de reserva e historico de uso'; END IF;
  RETURN NEW;
 END IF;
 SELECT * INTO s FROM "Sessao" WHERE id=NEW."sessaoId" FOR SHARE;
 IF NOT FOUND OR s."clinicaId"<>p."clinicaId" OR s."pacienteId"<>p."pacienteId" OR s."servicoId"<>p."servicoId" OR s."profissionalId"<>p."profissionalId" THEN RAISE EXCEPTION 'Sessao fora do contrato'; END IF;
 SELECT tipo INTO anterior FROM "MovimentoPacote" WHERE "pacoteId"=p.id AND "sessaoId"=s.id ORDER BY sequencia DESC LIMIT 1;
 IF NEW.tipo='reserva' THEN
  SELECT (s.inicio AT TIME ZONE "fusoHorario")::date INTO dia FROM "Clinica" WHERE id=p."clinicaId";
  IF dia<p."iniciaEm" OR dia>p."validadeAte" OR s.status NOT IN ('agendado','confirmado') OR ocupadas>=p.quantidade THEN RAISE EXCEPTION 'Sessao inelegivel ou saldo insuficiente'; END IF;
  IF EXISTS(SELECT 1 FROM (SELECT DISTINCT ON ("pacoteId") tipo FROM "MovimentoPacote" WHERE "sessaoId"=s.id ORDER BY "pacoteId",sequencia DESC) m WHERE tipo IN ('reserva','consumo')) THEN RAISE EXCEPTION 'Sessao ja coberta'; END IF;
 ELSIF NEW.tipo='consumo' THEN
  IF anterior IS DISTINCT FROM 'reserva' OR s.status<>'compareceu' THEN RAISE EXCEPTION 'Consumo exige reserva e comparecimento'; END IF;
 ELSIF NEW.tipo='devolucao' THEN
  SELECT * INTO ajuste FROM "AjustePacote" WHERE id=NEW."ajusteId";
  SELECT id INTO consumo FROM "MovimentoPacote" WHERE "pacoteId"=p.id AND "sessaoId"=s.id ORDER BY sequencia DESC LIMIT 1;
  IF NOT FOUND OR ajuste.id IS NULL OR anterior IS DISTINCT FROM 'consumo' OR ajuste."consumoId"<>consumo OR ajuste."clinicaId"<>NEW."clinicaId" OR ajuste.destino<>s.status OR ajuste."versaoSessao"+1<>s.versao OR NOT admin_ajuste_pacote(ajuste."autorizadorId",NEW."clinicaId") OR NOT admin_ajuste_pacote(NEW."autorId",NEW."clinicaId") THEN RAISE EXCEPTION 'Devolucao exige ajuste valido e correcao aprovada'; END IF;
 ELSIF NEW.tipo='liberacao' THEN
  IF anterior IS DISTINCT FROM 'reserva' THEN RAISE EXCEPTION 'Liberacao exige reserva ativa'; END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE OR REPLACE FUNCTION base_apuracao_repasse(cid uuid, cob uuid)
RETURNS TABLE ("clinicaId" uuid,"cobrancaId" uuid,"itemCobrancaId" uuid,"snapshotPrecoId" uuid,
 "profissionalId" uuid,"sessaoId" uuid,"eventoOrigemId" uuid,"versaoSessao" integer,
 "baseElegivelCentavos" integer,"comissaoTotalCentavos" integer,"recebidoCentavos" integer,
 "direitoCentavos" integer,"assinaturaConferida" text)
LANGUAGE sql STABLE AS $$
WITH base AS (
 SELECT c.id cobranca,i.id item,p.id snapshot,p."profissionalId" profissional,
 o."sessaoId" sessao,o."eventoId" evento,o."versaoSessao" revisao,c."liquidoCentavos" valor,p.conteudo,
 CASE WHEN p.conteudo->'repasse'->>'tipo'='percentual'
 THEN (c."liquidoCentavos"::bigint*(p.conteudo->'repasse'->>'pontosBase')::bigint+5000)/10000
 ELSE (p.conteudo->'repasse'->>'valorCentavos')::bigint END comissao
 FROM "Cobranca" c JOIN "ItemCobranca" i ON i."cobrancaId"=c.id
 JOIN "SnapshotPreco" p ON p.id=i."snapshotPrecoId" AND p."clinicaId"=c."clinicaId"
 JOIN "OrigemFaturamentoSessao" o ON o."clinicaId"=c."clinicaId" AND o."cobrancaId"=c.id AND o."itemCobrancaId"=i.id AND o.tipo='avulsa'
 JOIN "Sessao" s ON s.id=o."sessaoId" AND s."clinicaId"=c."clinicaId"
 JOIN "Profissional" pr ON pr.id=p."profissionalId" AND pr."clinicaId"=c."clinicaId"
 JOIN "Servico" se ON se.id=p."servicoId" AND se."clinicaId"=c."clinicaId"
 WHERE c.id=cob AND c."clinicaId"=cid AND i.quantidade=1 AND i."competenciaMensalidadeId" IS NULL
 AND (SELECT count(*) FROM "ItemCobranca" x WHERE x."cobrancaId"=c.id)=1
 AND NOT EXISTS(SELECT 1 FROM "Pacote" x WHERE x."itemCobrancaId"=i.id)
 AND NOT EXISTS(SELECT 1 FROM "CancelamentoCobranca" x WHERE x."cobrancaId"=c.id)
 AND s.status='compareceu' AND s.versao=o."versaoSessao" AND s."pacienteId"=c."pacienteId"
 AND s."servicoId"=p."servicoId" AND s."profissionalId"=p."profissionalId"
 AND s.inicio=(p.conteudo->>'instante')::timestamptz
 AND p.conteudo->'formato'='1'::jsonb AND p.conteudo->>'moeda'='BRL'
 AND p.conteudo->>'clinicaId'=cid::text AND p.conteudo->>'regraPrecoId'=p."regraPrecoId"::text
 AND p.conteudo->>'profissionalId'=p."profissionalId"::text AND p.conteudo->>'servicoId'=p."servicoId"::text
 AND jsonb_typeof(p.conteudo->'valorCentavos')='number' AND p.conteudo->>'valorCentavos'=i."valorCentavos"::text
 AND i."valorCentavos"=c."brutoCentavos" AND c."brutoCentavos"-c."descontoCentavos"=c."liquidoCentavos"
 AND ((p.conteudo->'repasse'->>'tipo'='fixo'
       AND ((p.conteudo->'repasse') - ARRAY['tipo','valorCentavos']::text[])='{}'::jsonb
       AND jsonb_typeof(p.conteudo->'repasse'->'valorCentavos')='number'
       AND (p.conteudo->'repasse'->>'valorCentavos') ~ '^\d+$'
       AND (p.conteudo->'repasse'->>'valorCentavos')::bigint BETWEEN 0 AND c."liquidoCentavos")
   OR (p.conteudo->'repasse'->>'tipo'='percentual'
       AND ((p.conteudo->'repasse') - ARRAY['tipo','pontosBase']::text[])='{}'::jsonb
       AND jsonb_typeof(p.conteudo->'repasse'->'pontosBase')='number'
       AND (p.conteudo->'repasse'->>'pontosBase') ~ '^\d+$'
       AND (p.conteudo->'repasse'->>'pontosBase')::bigint BETWEEN 0 AND 10000))
), movimentos AS (
 SELECT COALESCE(sum(recebido_liquido_alocacao(a.id)) FILTER(WHERE e.id IS NULL),0)::bigint recebido,
 COALESCE(jsonb_agg(jsonb_build_array(a.id,p.id,recebido_liquido_alocacao(a.id),e.id) ORDER BY a.id),'[]'::jsonb) fontes
 FROM "AlocacaoPagamento" a JOIN "Pagamento" p ON p.id=a."pagamentoId" AND p."clinicaId"=cid
 LEFT JOIN "EstornoPagamento" e ON e."pagamentoId"=p.id AND e."clinicaId"=cid
 WHERE a."cobrancaId"=cob
)
SELECT cid,b.cobranca,b.item,b.snapshot,b.profissional,b.sessao,b.evento,b.revisao,
 b.valor,b.comissao::integer,m.recebido::integer,
 CASE WHEN b.valor=0 THEN 0 ELSE ((2*b.comissao*m.recebido+b.valor)/(2*b.valor::bigint))::integer END,
 encode(sha256(convert_to(jsonb_build_array(cid,b.cobranca,b.item,b.snapshot,b.profissional,b.sessao,b.evento,b.revisao,b.valor,b.conteudo,m.fontes)::text,'UTF8')),'hex')
FROM base b CROSS JOIN movimentos m WHERE m.recebido BETWEEN 0 AND b.valor;
$$;
CREATE OR REPLACE FUNCTION montar_composicao_rateio_pacote(clinica uuid, cobranca uuid, politica uuid, decisoes jsonb)
RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE c record; i record; p record; snap record; pol record; d jsonb; u jsonb='[]';
 n integer; preco bigint; comissao bigint; recebido bigint; seq integer; h text; uid uuid;
 vinculo uuid; m record; s record; origem record; referencias uuid[]='{}'; ordens integer[]='{}';
 elegivel boolean; ativos integer;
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
   u=u||jsonb_build_array(jsonb_build_object('id',uid,'ordem',n,'vinculoId',NULL,'sessaoId',NULL,'versaoSessao',NULL,'profissionalId',NULL,'baseCentavos',preco,'comissaoCentavos',comissao,'elegivel',false));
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
   IF elegivel AND (m.tipo<>'consumo' OR s.status<>'compareceu' OR recebido<>c."liquidoCentavos"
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
 'baseTotalCentavos',c."liquidoCentavos",'comissaoTotalCentavos',comissao*p.quantidade,'recebidoCentavos',recebido,'sequenciaRazao',seq,'unidades',u);
END $$;
CREATE OR REPLACE FUNCTION assinatura_fonte_composicao_mensal(cid uuid,cob uuid) RETURNS text LANGUAGE plpgsql VOLATILE AS $$
DECLARE d "CondicoesRepasseMensalidade"%ROWTYPE; f jsonb; esperado jsonb; recebido bigint; vinculos jsonb;
BEGIN
 SELECT * INTO d FROM "CondicoesRepasseMensalidade" WHERE "clinicaId"=cid AND "cobrancaId"=cob ORDER BY versao DESC LIMIT 1;
 f=fonte_condicoes_repasse_mensal(cid,cob);
 IF d.id IS NULL OR f IS NULL OR d."politicaId" IS DISTINCT FROM (f->>'politicaId')::uuid
 OR d."fonteConferida" IS DISTINCT FROM assinatura_fonte_condicoes_mensais(f) THEN RETURN NULL; END IF;
 esperado=montar_condicoes_repasse_mensal(cid,cob,d.quantidade,d.regra,d.versao,d."referenciaFonte",d."referenciaValidacao");
 IF d.snapshot IS DISTINCT FROM esperado OR d.assinatura IS DISTINCT FROM assinatura_condicoes_repasse_mensal(d."politicaId",esperado) THEN RETURN NULL; END IF;
 SELECT COALESCE(sum(recebido_liquido_alocacao(a.id)),0) INTO recebido FROM "AlocacaoPagamento" a JOIN "Pagamento" p ON p.id=a."pagamentoId" AND p."clinicaId"=cid
 WHERE a."cobrancaId"=cob AND NOT EXISTS(SELECT 1 FROM "EstornoPagamento" e WHERE e."pagamentoId"=p.id AND e."clinicaId"=cid);
 IF recebido NOT BETWEEN 0 AND (esperado->'orcamento'->>'baseTotalCentavos')::bigint THEN RETURN NULL; END IF;
 SELECT COALESCE(jsonb_agg(jsonb_build_array(o."sessaoId",o."cobrancaId",o."versaoSessao",s.versao,s.status,s."pacienteId",s."servicoId",s."profissionalId",
 (SELECT c.id FROM "CompensacaoOrigemMensal" c WHERE c."clinicaId"=cid AND c."sessaoId"=o."sessaoId" AND c."versaoSessao"=s.versao)) ORDER BY o."sessaoId"),'[]'::jsonb)
 INTO vinculos FROM "OrigemFaturamentoSessao" o LEFT JOIN "Sessao" s ON s.id=o."sessaoId" AND s."clinicaId"=o."clinicaId"
 WHERE o."clinicaId"=cid AND o."competenciaMensalidadeId"=d."competenciaId" AND o.tipo='mensalidade';
 RETURN encode(sha256(convert_to(jsonb_build_array(d.id,esperado,f,recebido,vinculos)::text,'UTF8')),'hex');
END $$;
CREATE OR REPLACE FUNCTION montar_composicao_rateio_mensal(cid uuid,cob uuid,cond uuid,decisoes jsonb)
RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE declaracao "CondicoesRepasseMensalidade"%ROWTYPE; fonte jsonb; esperado jsonb;
 d jsonb; unidades jsonb='[]'; n integer; base bigint; comissao bigint;
 soma_base bigint=0; soma_comissao bigint=0; recebido bigint; h text; uid uuid;
 vinculo uuid; elegivel boolean; s record; o record; paciente uuid;
 ordens integer[]='{}'; referencias uuid[]='{}'; ativos integer;
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('recebiveis:'||cid::text,0));
 SELECT * INTO declaracao FROM "CondicoesRepasseMensalidade" WHERE "clinicaId"=cid AND "cobrancaId"=cob ORDER BY versao DESC LIMIT 1;
 fonte=fonte_condicoes_repasse_mensal(cid,cob);
 IF declaracao.id IS NULL OR declaracao.id IS DISTINCT FROM cond OR fonte IS NULL
 OR declaracao."politicaId" IS DISTINCT FROM (fonte->>'politicaId')::uuid
 OR declaracao."fonteConferida" IS DISTINCT FROM assinatura_fonte_condicoes_mensais(fonte)
 THEN RAISE EXCEPTION 'Condicoes mensais ausentes ou desatualizadas'; END IF;
 esperado=montar_condicoes_repasse_mensal(cid,cob,declaracao.quantidade,declaracao.regra,declaracao.versao,declaracao."referenciaFonte",declaracao."referenciaValidacao");
 IF declaracao.snapshot IS DISTINCT FROM esperado OR declaracao.assinatura IS DISTINCT FROM assinatura_condicoes_repasse_mensal(declaracao."politicaId",esperado)
 THEN RAISE EXCEPTION 'Condicoes mensais incompativeis'; END IF;
 SELECT "pacienteId" INTO paciente FROM "Cobranca" WHERE id=cob AND "clinicaId"=cid;
 SELECT COALESCE(sum(recebido_liquido_alocacao(a.id)),0) INTO recebido FROM "AlocacaoPagamento" a JOIN "Pagamento" p ON p.id=a."pagamentoId" AND p."clinicaId"=cid
 WHERE a."cobrancaId"=cob AND NOT EXISTS(SELECT 1 FROM "EstornoPagamento" e WHERE e."pagamentoId"=p.id AND e."clinicaId"=cid);
 IF recebido NOT BETWEEN 0 AND (esperado->'orcamento'->>'baseTotalCentavos')::bigint THEN RAISE EXCEPTION 'Recebimento mensal incompativel'; END IF;
 IF jsonb_typeof(decisoes) IS DISTINCT FROM 'array' OR jsonb_array_length(decisoes)<>declaracao.quantidade
 THEN RAISE EXCEPTION 'Composicao mensal incompleta'; END IF;
 FOR d IN SELECT value FROM jsonb_array_elements(decisoes) LOOP
  IF jsonb_typeof(d) IS DISTINCT FROM 'object' OR jsonb_typeof(d->'ordem') IS DISTINCT FROM 'number'
  OR d->>'ordem' !~ '^[0-9]+$' OR jsonb_typeof(d->'baseCentavos') IS DISTINCT FROM 'number'
  OR d->>'baseCentavos' !~ '^[0-9]+$' OR jsonb_typeof(d->'comissaoCentavos') IS DISTINCT FROM 'number'
  OR d->>'comissaoCentavos' !~ '^[0-9]+$' OR jsonb_typeof(d->'elegivel') IS DISTINCT FROM 'boolean'
  OR NOT(d ? 'vinculoId') THEN RAISE EXCEPTION 'Decisao mensal invalida'; END IF;
  n=(d->>'ordem')::integer; base=(d->>'baseCentavos')::bigint; comissao=(d->>'comissaoCentavos')::bigint;
  vinculo=(d->>'vinculoId')::uuid; elegivel=(d->>'elegivel')::boolean;
  IF n NOT BETWEEN 1 AND declaracao.quantidade OR n=ANY(ordens)
  OR base NOT BETWEEN 0 AND 999999999 OR comissao NOT BETWEEN 0 AND base
  OR (vinculo IS NOT NULL AND vinculo=ANY(referencias))
  OR d<>jsonb_build_object('ordem',n,'vinculoId',vinculo,'baseCentavos',base,'comissaoCentavos',comissao,'elegivel',elegivel)
  THEN RAISE EXCEPTION 'Decisao mensal duplicada ou incompativel'; END IF;
  ordens=array_append(ordens,n); soma_base=soma_base+base; soma_comissao=soma_comissao+comissao;
  h=encode(sha256(convert_to('am:rateio:mensalidade:'||declaracao."competenciaId"::text||':'||n::text,'UTF8')),'hex');
  uid=(substr(h,1,8)||'-'||substr(h,9,4)||'-8'||substr(h,14,3)||'-8'||substr(h,18,3)||'-'||substr(h,21,12))::uuid;
  IF vinculo IS NULL THEN
   IF elegivel THEN RAISE EXCEPTION 'Unidade mensal sem vinculo nao elegivel'; END IF;
   unidades=unidades||jsonb_build_array(jsonb_build_object('id',uid,'ordem',n,'sessaoId',NULL,'versaoSessao',NULL,'profissionalId',NULL,'baseCentavos',base,'comissaoCentavos',comissao,'elegivel',false));
  ELSE
   referencias=array_append(referencias,vinculo);
   SELECT * INTO o FROM "OrigemFaturamentoSessao" WHERE "sessaoId"=vinculo AND "clinicaId"=cid AND "competenciaMensalidadeId"=declaracao."competenciaId" AND "cobrancaId"=cob AND tipo='mensalidade';
   SELECT * INTO s FROM "Sessao" WHERE id=vinculo AND "clinicaId"=cid;
   IF o."sessaoId" IS NULL OR s.id IS NULL OR s."pacienteId" IS DISTINCT FROM paciente
   OR s."servicoId"::text IS DISTINCT FROM esperado->'origem'->>'servicoId'
   OR s."profissionalId"::text IS DISTINCT FROM esperado->'origem'->>'profissionalContratadoId'
   OR NOT versao_origem_mensal_conferida(cid,s.id,o."versaoSessao",s.versao,s.status) OR (elegivel AND s.status<>'compareceu')
   THEN RAISE EXCEPTION 'Vinculo mensal exige conferencia'; END IF;
   unidades=unidades||jsonb_build_array(jsonb_build_object('id',uid,'ordem',n,'sessaoId',s.id,'versaoSessao',s.versao,'profissionalId',s."profissionalId",'baseCentavos',base,'comissaoCentavos',comissao,'elegivel',elegivel));
  END IF;
 END LOOP;
 IF soma_base<>(esperado->'orcamento'->>'baseTotalCentavos')::bigint OR soma_comissao<>(esperado->'orcamento'->>'comissaoTotalCentavos')::bigint
 THEN RAISE EXCEPTION 'Composicao mensal nao conserva orcamento'; END IF;
 SELECT count(*) INTO ativos FROM "OrigemFaturamentoSessao" WHERE "competenciaMensalidadeId"=declaracao."competenciaId" AND "clinicaId"=cid AND tipo='mensalidade';
 IF ativos<>cardinality(referencias) THEN RAISE EXCEPTION 'Composicao mensal omite vinculos'; END IF;
 SELECT jsonb_agg(value ORDER BY (value->>'ordem')::integer) INTO unidades FROM jsonb_array_elements(unidades);
 RETURN jsonb_build_object('condicoes',esperado,'origemConferida',esperado->'origem','politicaId',declaracao."politicaId",'versaoPolitica',(fonte->>'versaoPolitica')::integer,
 'metodoRateio','maiores_medias_v1','recebidoCentavos',recebido,'unidades',unidades);
END $$;
CREATE OR REPLACE FUNCTION movimentos_caixa_diario(cid uuid, dia date, fuso text)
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
    UNION ALL
    SELECT r.id,r."valorCentavos" valor,'reversao_contabil_sem_comprovacao_de_devolucao'::text motivo
    FROM "ReversaoAlocacaoPagamento" r JOIN "Pagamento" p ON p.id=r."pagamentoId" AND p."clinicaId"=r."clinicaId"
    WHERE r."clinicaId"=cid AND p.metodo='dinheiro' AND (r."criadoEm" AT TIME ZONE fuso)::date=dia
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
CREATE FUNCTION fonte_documento_recibo_original_v1(cid uuid,rid uuid) RETURNS jsonb LANGUAGE plpgsql VOLATILE AS $$
DECLARE r record; a record; alocacoes jsonb='[]'; profissionais jsonb; soma bigint=0;
BEGIN
 SELECT rc.id,rc.numero,rc."emitidoEm",p.id AS pid,p.metodo,p."recebidoEm",p."valorCentavos"
 INTO r FROM "ReciboPagamento" rc JOIN "Pagamento" p ON p.id=rc."pagamentoId" AND p."clinicaId"=rc."clinicaId"
 WHERE rc.id=rid AND rc."clinicaId"=cid;
 IF r.id IS NULL THEN RETURN NULL; END IF;
 FOR a IN SELECT al.id,al."cobrancaId",al."valorCentavos",b."pacienteId",btrim(pa.nome) nome
 FROM "AlocacaoPagamento" al JOIN "Cobranca" b ON b.id=al."cobrancaId" AND b."clinicaId"=cid
 JOIN "Paciente" pa ON pa.id=b."pacienteId" AND pa."clinicaId"=cid
 WHERE al."pagamentoId"=r.pid ORDER BY al.id LOOP
  -- Fontes financeiras concretas; o operador deve declarar exatamente este conjunto.
  -- Não escolhe emitente/pagador nem transforma profissional em beneficiário do dinheiro.
  SELECT COALESCE(jsonb_agg(jsonb_build_object('profissionalId',pr.id,'nome',btrim(pr.nome)) ORDER BY pr.id),'[]'::jsonb)
  INTO profissionais FROM "Profissional" pr WHERE pr."clinicaId"=cid AND pr.id IN (
   SELECT sp."profissionalId" FROM "ItemCobranca" i JOIN "SnapshotPreco" sp ON sp.id=i."snapshotPrecoId" AND sp."clinicaId"=cid WHERE i."cobrancaId"=a."cobrancaId"
   UNION SELECT ct."profissionalId" FROM "ItemCobranca" i JOIN "CompetenciaMensalidade" m ON m.id=i."competenciaMensalidadeId" AND m."clinicaId"=cid
    JOIN "ContratoMensalidade" ct ON ct.id=m."contratoId" AND ct."clinicaId"=cid WHERE i."cobrancaId"=a."cobrancaId"
   UNION SELECT s."profissionalId" FROM "OrigemFaturamentoSessao" o JOIN "Sessao" s ON s.id=o."sessaoId" AND s."clinicaId"=cid
    WHERE o."clinicaId"=cid AND o."cobrancaId"=a."cobrancaId"
  );
  IF jsonb_array_length(profissionais) NOT BETWEEN 1 AND 1000 OR length(a.nome) NOT BETWEEN 1 AND 160 THEN RETURN NULL; END IF;
  alocacoes=alocacoes||jsonb_build_array(jsonb_build_object('alocacaoId',a.id,'clinicaId',cid,'pagamentoId',r.pid,
   'cobrancaId',a."cobrancaId",'valorCentavos',a."valorCentavos",'beneficiario',jsonb_build_object('pacienteId',a."pacienteId",'nome',a.nome),'profissionais',profissionais));
  soma=soma+a."valorCentavos";
 END LOOP;
 IF jsonb_array_length(alocacoes) NOT BETWEEN 1 AND 20 OR soma<>r."valorCentavos"
 OR jsonb_array_length(alocacoes)<>(SELECT count(*) FROM "AlocacaoPagamento" WHERE "pagamentoId"=r.pid) THEN RETURN NULL; END IF;
 RETURN jsonb_build_object('origem',jsonb_build_object('clinicaId',cid,'reciboId',r.id,'pagamentoId',r.pid,'referencia','REC-'||lpad(r.numero::text,greatest(8,length(r.numero::text)),'0')),
 'emitidoEm',to_char(r."emitidoEm" AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
 'pagamento',jsonb_build_object('id',r.pid,'clinicaId',cid,'metodo',r.metodo,'recebidoEm',to_char(r."recebidoEm" AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),'valorCentavos',r."valorCentavos"),'alocacoes',alocacoes);
END $$;
CREATE OR REPLACE FUNCTION fonte_documento_recibo(cid uuid,rid uuid) RETURNS jsonb LANGUAGE sql VOLATILE AS $$
 SELECT fonte_documento_recibo_original_v1(cid,rid)||jsonb_build_object('formatoFonte',2,'reversoes',COALESCE((
  SELECT jsonb_agg(jsonb_build_object('id',r.id,'alocacaoId',r."alocacaoId",'cobrancaId',r."cobrancaId",'valorCentavos',r."valorCentavos",'criadoEm',to_char(r."criadoEm" AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')) ORDER BY r.id)
  FROM "ReversaoAlocacaoPagamento" r JOIN "ReciboPagamento" rc ON rc."pagamentoId"=r."pagamentoId" AND rc."clinicaId"=r."clinicaId" WHERE rc.id=rid AND r."clinicaId"=cid),'[]'::jsonb));
$$;
CREATE OR REPLACE FUNCTION montar_original_documento_recibo(cid uuid,rid uuid,d jsonb) RETURNS jsonb LANGUAGE plpgsql VOLATILE AS $$
DECLARE f jsonb; parte jsonb; a jsonb; ref jsonb; alocacoes jsonb='[]'; ids jsonb;
BEGIN
 IF EXISTS(SELECT 1 FROM "ReversaoAlocacaoPagamento" r JOIN "ReciboPagamento" rc ON rc."pagamentoId"=r."pagamentoId" AND rc."clinicaId"=r."clinicaId" WHERE rc.id=rid AND r."clinicaId"=cid) THEN RAISE EXCEPTION 'Documento original nao admite nova declaracao apos reversao'; END IF;
 f=fonte_documento_recibo(cid,rid);
 IF f IS NULL OR jsonb_typeof(d) IS DISTINCT FROM 'object'
 OR d->>'reciboId' IS DISTINCT FROM rid::text OR d->>'fonteConferida' IS DISTINCT FROM assinatura_fonte_documento_recibo(cid,rid)
 OR d->'confirmarDeclaracaoDeFontes' IS DISTINCT FROM 'true'::jsonb
 OR NOT texto_documento_recibo_valido(d->'referenciaValidacaoProposta')
 OR jsonb_typeof(d->'alocacoes') IS DISTINCT FROM 'array'
 OR d-ARRAY['reciboId','chavePedido','fonteConferida','emitente','pagador','referenciaValidacaoProposta','confirmarDeclaracaoDeFontes','alocacoes']::text[]<>'{}'::jsonb
 THEN RAISE EXCEPTION 'Declaracao documental incompativel'; END IF;
 FOR parte IN SELECT value FROM jsonb_array_elements(jsonb_build_array(d->'emitente',d->'pagador')) LOOP
  IF jsonb_typeof(parte) IS DISTINCT FROM 'object' OR parte->>'tipo' IS NULL OR parte->>'tipo' NOT IN ('PF','PJ')
  OR parte->>'fonte' IS DISTINCT FROM 'declaracao_documental' OR NOT texto_documento_recibo_valido(parte->'nome')
  OR NOT texto_documento_recibo_valido(parte->'referenciaFonte')
  OR parte-ARRAY['tipo','nome','fonte','referenciaFonte']::text[]<>'{}'::jsonb THEN RAISE EXCEPTION 'Partes documentais invalidas'; END IF;
 END LOOP;
 IF jsonb_array_length(d->'alocacoes')<>jsonb_array_length(f->'alocacoes') THEN RAISE EXCEPTION 'Declaracao omite alocacoes'; END IF;
 FOR a IN SELECT value FROM jsonb_array_elements(f->'alocacoes') LOOP
  IF (SELECT count(*) FROM jsonb_array_elements(d->'alocacoes') x WHERE x->>'alocacaoId'=a->>'alocacaoId')<>1
  THEN RAISE EXCEPTION 'Alocacao documental divergente'; END IF;
  SELECT value INTO ref FROM jsonb_array_elements(d->'alocacoes') WHERE value->>'alocacaoId'=a->>'alocacaoId';
  SELECT jsonb_agg(value->'profissionalId' ORDER BY value->>'profissionalId') INTO ids FROM jsonb_array_elements(a->'profissionais');
  IF NOT texto_documento_recibo_valido(ref->'referenciaFonte') OR ref->'profissionalIds' IS DISTINCT FROM ids
  OR ref-ARRAY['alocacaoId','referenciaFonte','profissionalIds']::text[]<>'{}'::jsonb THEN RAISE EXCEPTION 'Vinculos profissionais nao conferidos'; END IF;
  alocacoes=alocacoes||jsonb_build_array(a||jsonb_build_object('fonteProfissionais',jsonb_build_object('tipo','vinculos_da_cobranca_conferidos','referenciaFonte',ref->'referenciaFonte')));
 END LOOP;
 RETURN jsonb_build_object('formato',1,'natureza','recibo_financeiro_interno','origem',f->'origem','emitidoEm',f->'emitidoEm','pagamento',f->'pagamento',
 'modelo',jsonb_build_object('versao',1,'decisao','D-16','estado','pendente_validacao','referenciaValidacaoProposta',d->'referenciaValidacaoProposta','confirmarDeclaracaoDeFontes',true),
 'emitente',d->'emitente','pagador',d->'pagador','alocacoes',alocacoes);
END $$;
CREATE OR REPLACE FUNCTION proteger_documento_recibo() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE esperado jsonb;
BEGIN
 IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'Documento de recibo imutavel'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('recebiveis:'||NEW."clinicaId"::text,0));
 IF NOT EXISTS(SELECT 1 FROM "Usuario" u JOIN "Clinica" cl ON cl.id=u."clinicaId" AND cl.ativa
 JOIN "UsuarioPerfil" up ON up."usuarioId"=u.id JOIN "Perfil" p ON p.id=up."perfilId" AND p.codigo='admin'
 WHERE u.id=NEW."autorId" AND u."clinicaId"=NEW."clinicaId" AND u.ativo AND u."desativadoEm" IS NULL)
 THEN RAISE EXCEPTION 'Documento exige administrador atual'; END IF;
 IF NEW.declaracao->>'chavePedido' IS DISTINCT FROM NEW."chavePedido"::text
 OR NEW."fonteHash" IS DISTINCT FROM assinatura_fonte_documento_recibo(NEW."clinicaId",NEW."reciboId")
 OR NEW."pedidoHash" IS DISTINCT FROM encode(sha256(convert_to(NEW.declaracao::text,'UTF8')),'hex')
 THEN RAISE EXCEPTION 'Fonte ou pedido documental divergente'; END IF;
 esperado=montar_original_documento_recibo(NEW."clinicaId",NEW."reciboId",NEW.declaracao);
 IF NEW.original IS DISTINCT FROM esperado OR NEW."pagamentoId" IS DISTINCT FROM (esperado->'origem'->>'pagamentoId')::uuid
 OR NEW."originalHash" IS DISTINCT FROM encode(sha256(convert_to(esperado::text,'UTF8')),'hex')
 OR NEW."pdfHash" IS DISTINCT FROM encode(sha256(NEW."pdfOriginal"),'hex') OR substring(NEW."pdfOriginal" FROM 1 FOR 5)<>convert_to('%PDF-','UTF8')
 THEN RAISE EXCEPTION 'Original documental divergente'; END IF;
 IF EXISTS(SELECT 1 FROM "EstornoPagamento" WHERE "pagamentoId"=NEW."pagamentoId") THEN RAISE EXCEPTION 'Pagamento estornado nao admite novo documento'; END IF;
 IF EXISTS(SELECT 1 FROM "ReversaoAlocacaoPagamento" WHERE "pagamentoId"=NEW."pagamentoId") THEN RAISE EXCEPTION 'Reversao exige demonstrativo preservando original'; END IF;
 RETURN NEW;
END $$;
CREATE OR REPLACE FUNCTION proteger_proposta_estorno_compartilhado() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE anterior "PropostaEstornoCompartilhado";
BEGIN
 IF TG_OP <> 'INSERT' THEN RAISE EXCEPTION 'Proposta imutável' USING ERRCODE='23514'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('recebiveis:' || NEW."clinicaId"::text,0));
 IF NOT EXISTS(SELECT 1 FROM "Pagamento" WHERE id=NEW."pagamentoId" AND "clinicaId"=NEW."clinicaId")
 OR NOT EXISTS(SELECT 1 FROM "Usuario" WHERE id=NEW."autorId" AND "clinicaId"=NEW."clinicaId" AND ativo AND "desativadoEm" IS NULL)
 OR NOT EXISTS(SELECT 1 FROM "Clinica" WHERE id=NEW."clinicaId" AND ativa)
 OR NOT EXISTS(SELECT 1 FROM "UsuarioPerfil" u JOIN "Perfil" p ON p.id=u."perfilId" WHERE u."usuarioId"=NEW."autorId" AND (p.codigo='admin' OR (NEW.versao=1 AND p.codigo='financeiro')))
 THEN RAISE EXCEPTION 'Acesso negado' USING ERRCODE='23514'; END IF;
 IF EXISTS(SELECT 1 FROM "EstornoPagamento" WHERE "pagamentoId"=NEW."pagamentoId")
 OR (SELECT count(*) FROM "AlocacaoPagamento" WHERE "pagamentoId"=NEW."pagamentoId")<2
 OR (SELECT sum("valorCentavos") FROM "AlocacaoPagamento" WHERE "pagamentoId"=NEW."pagamentoId") IS DISTINCT FROM (SELECT "valorCentavos"::bigint FROM "Pagamento" WHERE id=NEW."pagamentoId")
 OR NEW.plano->>'fonteHash' IS DISTINCT FROM NEW."fonteHash"::text
 OR NEW.plano->>'estado' IS DISTINCT FROM 'solicitado'
 OR NEW.plano->>'formato' IS DISTINCT FROM '1'
 OR jsonb_typeof(NEW.plano->'itens') IS DISTINCT FROM 'array'
 OR jsonb_array_length(NEW.plano->'itens')=0
 THEN RAISE EXCEPTION 'Fonte ou plano incompatível' USING ERRCODE='23514'; END IF;
 IF (SELECT sum((i->>'valorCentavos')::bigint) FROM jsonb_array_elements(NEW.plano->'itens') i) IS DISTINCT FROM (NEW.plano->>'totalCentavos')::bigint
 OR (SELECT count(*) FROM jsonb_array_elements(NEW.plano->'itens')) <> (SELECT count(DISTINCT i->>'alocacaoId') FROM jsonb_array_elements(NEW.plano->'itens') i)
 OR EXISTS(SELECT 1 FROM jsonb_array_elements(NEW.plano->'itens') i WHERE NOT EXISTS (
  SELECT 1 FROM "AlocacaoPagamento" a JOIN "Cobranca" c ON c.id=a."cobrancaId"
  WHERE a.id=(i->>'alocacaoId')::uuid AND a."pagamentoId"=NEW."pagamentoId" AND c."clinicaId"=NEW."clinicaId"
  AND c.id=(i->>'cobrancaId')::uuid AND (i->>'valorCentavos')::bigint BETWEEN 1 AND recebido_liquido_alocacao(a.id)
  AND (i->>'limiteLiquidoCentavos')::bigint=recebido_liquido_alocacao(a.id)
 )) THEN RAISE EXCEPTION 'Limite ou soma por alocação inválidos' USING ERRCODE='23514'; END IF;
 IF NEW.versao=2 THEN
  SELECT * INTO anterior FROM "PropostaEstornoCompartilhado" WHERE id=NEW."anteriorId";
  IF anterior.id IS NULL OR anterior.versao<>1 OR anterior."clinicaId"<>NEW."clinicaId" OR anterior."pagamentoId"<>NEW."pagamentoId" OR anterior."fonteHash"<>NEW."fonteHash" OR anterior.pedido<>NEW.pedido OR anterior.plano<>NEW.plano THEN
   RAISE EXCEPTION 'Antecessor incompatível' USING ERRCODE='23514';
  END IF;
 END IF;
 RETURN NEW;
END $$;

-- Orçamento GLOBAL no fim da transação: cobre INSERT multirow, várias execuções,
-- comandos distintos e coexistência com integral. O BEFORE não basta por snapshot.
CREATE FUNCTION conferir_orcamento_global_reversao() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE cid uuid; pid uuid;
BEGIN
 cid=NEW."clinicaId"; pid=NEW."pagamentoId";
 PERFORM pg_advisory_xact_lock(hashtextextended('recebiveis:'||cid::text,0));
 IF EXISTS(
  SELECT 1 FROM "AlocacaoPagamento" a
  JOIN "Pagamento" p ON p.id=a."pagamentoId"
  WHERE p.id=pid AND (
   p."clinicaId"<>cid
   OR COALESCE((SELECT sum(r."valorCentavos")::bigint FROM "ReversaoAlocacaoPagamento" r WHERE r."alocacaoId"=a.id),0)>a."valorCentavos"::bigint
   OR EXISTS(SELECT 1 FROM "ReversaoAlocacaoPagamento" r WHERE r."alocacaoId"=a.id AND (r."clinicaId"<>cid OR r."cobrancaId"<>a."cobrancaId" OR r."pagamentoId"<>pid))
   OR (EXISTS(SELECT 1 FROM "EstornoPagamento" e WHERE e."pagamentoId"=pid) AND EXISTS(SELECT 1 FROM "ReversaoAlocacaoPagamento" r WHERE r."pagamentoId"=pid))
  )
 ) THEN RAISE EXCEPTION 'Orcamento global da alocacao excedido ou integral duplicado' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
CREATE CONSTRAINT TRIGGER "ReversaoAlocacaoPagamento_orcamento_global" AFTER INSERT ON "ReversaoAlocacaoPagamento" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION conferir_orcamento_global_reversao();
CREATE CONSTRAINT TRIGGER "EstornoPagamento_orcamento_global_reversao" AFTER INSERT ON "EstornoPagamento" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION conferir_orcamento_global_reversao();
