-- Composição interna de pacotes sem desconto; não gera apuração ou liquidação.
CREATE FUNCTION montar_composicao_rateio_pacote(clinica uuid, cobranca uuid, politica uuid, decisoes jsonb)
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
 SELECT COALESCE(sum(a."valorCentavos"),0) INTO recebido FROM "AlocacaoPagamento" a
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

CREATE FUNCTION assinatura_composicao_rateio_pacote(s jsonb) RETURNS text LANGUAGE sql IMMUTABLE STRICT AS $$
 SELECT encode(sha256(convert_to(s::text,'UTF8')),'hex');
$$;
CREATE TABLE "ComposicaoRateioPacote" (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),"clinicaId" uuid NOT NULL REFERENCES "Clinica"(id),
 "cobrancaId" uuid NOT NULL REFERENCES "Cobranca"(id),"politicaId" uuid NOT NULL REFERENCES "PoliticaRateioRepasse"(id),
 versao integer NOT NULL CHECK(versao>=1),"anteriorId" uuid UNIQUE REFERENCES "ComposicaoRateioPacote"(id),
 decisoes jsonb NOT NULL,snapshot jsonb NOT NULL,"fonteHash" char(64) NOT NULL CHECK("fonteHash" ~ '^[a-f0-9]{64}$'),
 assinatura char(64) NOT NULL CHECK(assinatura ~ '^[a-f0-9]{64}$'),
 "referenciaValidacao" varchar(160) NOT NULL CHECK(length("referenciaValidacao")>0 AND "referenciaValidacao" !~ '^[[:space:]]|[[:space:]]$'),
 "confirmarAprovacao" boolean NOT NULL CHECK("confirmarAprovacao"),"autorId" uuid NOT NULL,"chavePedido" uuid NOT NULL,
 "pedidoHash" char(64) NOT NULL CHECK("pedidoHash" ~ '^[a-f0-9]{64}$'),"criadoEm" timestamptz(3) NOT NULL DEFAULT clock_timestamp(),
 UNIQUE("cobrancaId",versao),UNIQUE("clinicaId","autorId","chavePedido")
);
CREATE INDEX "ComposicaoRateioPacote_clinicaId_cobrancaId_versao_idx" ON "ComposicaoRateioPacote"("clinicaId","cobrancaId",versao);
CREATE FUNCTION proteger_composicao_rateio_pacote() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE anterior record; esperado jsonb;
BEGIN
 IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'Composicao de pacote imutavel'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('recebiveis:'||NEW."clinicaId"::text,0));
 IF NOT EXISTS(SELECT 1 FROM "Usuario" u JOIN "Clinica" c ON c.id=u."clinicaId" AND c.ativa
 JOIN "UsuarioPerfil" up ON up."usuarioId"=u.id JOIN "Perfil" p ON p.id=up."perfilId" AND p.codigo='admin'
 WHERE u.id=NEW."autorId" AND u."clinicaId"=NEW."clinicaId" AND u.ativo AND u."desativadoEm" IS NULL)
 THEN RAISE EXCEPTION 'Composicao exige admin atual da clinica'; END IF;
 SELECT * INTO anterior FROM "ComposicaoRateioPacote" WHERE "cobrancaId"=NEW."cobrancaId" ORDER BY versao DESC LIMIT 1;
 IF NEW."anteriorId" IS DISTINCT FROM anterior.id OR NEW.versao<>COALESCE(anterior.versao,0)+1
 THEN RAISE EXCEPTION 'Revisao anterior de composicao divergente'; END IF;
 esperado=montar_composicao_rateio_pacote(NEW."clinicaId",NEW."cobrancaId",NEW."politicaId",NEW.decisoes);
 IF NEW.snapshot<>esperado OR NEW.assinatura<>assinatura_composicao_rateio_pacote(esperado)
 THEN RAISE EXCEPTION 'Snapshot ou assinatura de composicao divergente'; END IF;
 IF anterior.assinatura=NEW.assinatura THEN RAISE EXCEPTION 'Composicao sem alteracao'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER "ComposicaoRateioPacote_proteger" BEFORE INSERT OR UPDATE OR DELETE ON "ComposicaoRateioPacote"
FOR EACH ROW EXECUTE FUNCTION proteger_composicao_rateio_pacote();
ALTER TABLE "EventoFinanceiro" DROP CONSTRAINT "EventoFinanceiro_recurso_check";
ALTER TABLE "EventoFinanceiro" ADD CONSTRAINT "EventoFinanceiro_recurso_check" CHECK (
 recurso IN ('regra_preco','snapshot_preco','cobranca','pagamento','estorno_pagamento','pacote',
 'mensalidade','competencia_mensalidade','origem_sessao','ajuste_origem_mensal','compensacao_mensal',
 'ajuste_origem_avulsa','compensacao_avulsa','aprovar_cancel_avulsa','cancelamento_avulsa',
 'aprov_cancel_recebida','cancel_avulsa_recebida','processamento_sessao','politica_faturamento',
 'despesa','liquidacao_despesa','caixa_diario','fechamento_caixa','ajuste_fechamento','apuracao_repasse','liquidacao_repasse','politica_rateio_repasse','composicao_rateio_pacote')
);
CREATE FUNCTION auditar_composicao_rateio_pacote() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM "EventoFinanceiro" e WHERE e.recurso='composicao_rateio_pacote' AND e.acao='criar'
 AND e."registroId"=NEW.id AND e."clinicaId"=NEW."clinicaId" AND e."atorId"=NEW."autorId"
 AND e."correlacaoId"=NEW."chavePedido" AND e.xmin::text=(txid_current()%4294967296)::text)
 THEN RAISE EXCEPTION 'Composicao exige auditoria nova'; END IF;
 RETURN NEW;
END $$;
CREATE CONSTRAINT TRIGGER "ComposicaoRateioPacote_auditoria" AFTER INSERT ON "ComposicaoRateioPacote"
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION auditar_composicao_rateio_pacote();
