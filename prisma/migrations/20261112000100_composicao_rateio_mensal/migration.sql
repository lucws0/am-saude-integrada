-- Fonte canônica conferida no próprio banco, independente da serialização JS.
CREATE FUNCTION versao_origem_mensal_conferida(cid uuid,sid uuid,versao_original integer,versao_atual integer,status_atual text)
RETURNS boolean LANGUAGE sql VOLATILE AS $$
 SELECT versao_atual=versao_original OR (versao_atual>versao_original AND EXISTS(
 SELECT 1 FROM "CompensacaoOrigemMensal" c
 JOIN "AjusteOrigemMensal" a ON a.id=c."ajusteId" AND a."clinicaId"=c."clinicaId" AND a."sessaoId"=c."sessaoId"
 JOIN "TransicaoSessao" t ON t.id=c."transicaoId" AND t."clinicaId"=c."clinicaId" AND t."sessaoId"=c."sessaoId"
 JOIN "OutboxSessao" e ON e.id=c."eventoId" AND e."clinicaId"=c."clinicaId" AND e."sessaoId"=c."sessaoId"
 WHERE c."clinicaId"=cid AND c."sessaoId"=sid AND c."versaoSessao"=versao_atual
 AND a."versaoSessao"=versao_atual-1 AND a."manterMensalidade" AND a.destino=status_atual
 AND t.versao=versao_atual AND t.correcao AND t.anterior=a.anterior AND t.atual=a.destino
 AND e."versaoSessao"=versao_atual AND e.tipo='conclusao_corrigida' AND e."chaveNegocio"='correcao:'||sid::text||':'||versao_atual::text
 AND c.efeito=CASE WHEN a.destino='compareceu' THEN 'restabelecer_cobertura' WHEN a.anterior='compareceu' THEN 'retirar_cobertura' ELSE 'manter_sem_cobertura' END));
$$;
CREATE FUNCTION assinatura_fonte_composicao_mensal(cid uuid,cob uuid) RETURNS text LANGUAGE plpgsql VOLATILE AS $$
DECLARE d "CondicoesRepasseMensalidade"%ROWTYPE; f jsonb; esperado jsonb; recebido bigint; vinculos jsonb;
BEGIN
 SELECT * INTO d FROM "CondicoesRepasseMensalidade" WHERE "clinicaId"=cid AND "cobrancaId"=cob ORDER BY versao DESC LIMIT 1;
 f=fonte_condicoes_repasse_mensal(cid,cob);
 IF d.id IS NULL OR f IS NULL OR d."politicaId" IS DISTINCT FROM (f->>'politicaId')::uuid
 OR d."fonteConferida" IS DISTINCT FROM assinatura_fonte_condicoes_mensais(f) THEN RETURN NULL; END IF;
 esperado=montar_condicoes_repasse_mensal(cid,cob,d.quantidade,d.regra,d.versao,d."referenciaFonte",d."referenciaValidacao");
 IF d.snapshot IS DISTINCT FROM esperado OR d.assinatura IS DISTINCT FROM assinatura_condicoes_repasse_mensal(d."politicaId",esperado) THEN RETURN NULL; END IF;
 SELECT COALESCE(sum(a."valorCentavos"),0) INTO recebido FROM "AlocacaoPagamento" a JOIN "Pagamento" p ON p.id=a."pagamentoId" AND p."clinicaId"=cid
 WHERE a."cobrancaId"=cob AND NOT EXISTS(SELECT 1 FROM "EstornoPagamento" e WHERE e."pagamentoId"=p.id AND e."clinicaId"=cid);
 IF recebido NOT BETWEEN 0 AND (esperado->'orcamento'->>'baseTotalCentavos')::bigint THEN RETURN NULL; END IF;
 SELECT COALESCE(jsonb_agg(jsonb_build_array(o."sessaoId",o."cobrancaId",o."versaoSessao",s.versao,s.status,s."pacienteId",s."servicoId",s."profissionalId",
 (SELECT c.id FROM "CompensacaoOrigemMensal" c WHERE c."clinicaId"=cid AND c."sessaoId"=o."sessaoId" AND c."versaoSessao"=s.versao)) ORDER BY o."sessaoId"),'[]'::jsonb)
 INTO vinculos FROM "OrigemFaturamentoSessao" o LEFT JOIN "Sessao" s ON s.id=o."sessaoId" AND s."clinicaId"=o."clinicaId"
 WHERE o."clinicaId"=cid AND o."competenciaMensalidadeId"=d."competenciaId" AND o.tipo='mensalidade';
 RETURN encode(sha256(convert_to(jsonb_build_array(d.id,esperado,f,recebido,vinculos)::text,'UTF8')),'hex');
END $$;
-- Composição administrativa mensal com orçamento explícito; sem apuração/liquidação.
CREATE FUNCTION montar_composicao_rateio_mensal(cid uuid,cob uuid,cond uuid,decisoes jsonb)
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
 SELECT COALESCE(sum(a."valorCentavos"),0) INTO recebido FROM "AlocacaoPagamento" a JOIN "Pagamento" p ON p.id=a."pagamentoId" AND p."clinicaId"=cid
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
CREATE FUNCTION assinatura_composicao_rateio_mensal(s jsonb) RETURNS text LANGUAGE sql IMMUTABLE STRICT AS $$
 SELECT encode(sha256(convert_to(s::text,'UTF8')),'hex');
$$;

CREATE TABLE "ComposicaoRateioMensalidade" (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),"clinicaId" uuid NOT NULL REFERENCES "Clinica"(id),
 "cobrancaId" uuid NOT NULL REFERENCES "Cobranca"(id),"politicaId" uuid NOT NULL REFERENCES "PoliticaRateioRepasse"(id),
 "condicoesId" uuid NOT NULL REFERENCES "CondicoesRepasseMensalidade"(id),
 versao integer NOT NULL CHECK(versao>=1),"anteriorId" uuid UNIQUE REFERENCES "ComposicaoRateioMensalidade"(id),
 decisoes jsonb NOT NULL,snapshot jsonb NOT NULL,"fonteHash" char(64) NOT NULL CHECK("fonteHash" ~ '^[a-f0-9]{64}$'),
 assinatura char(64) NOT NULL CHECK(assinatura ~ '^[a-f0-9]{64}$'),
 "referenciaValidacao" varchar(160) NOT NULL CHECK(length("referenciaValidacao")>0 AND "referenciaValidacao" !~ '^[[:space:]]|[[:space:]]$'),
 "confirmarAprovacao" boolean NOT NULL CHECK("confirmarAprovacao"),"autorId" uuid NOT NULL,"chavePedido" uuid NOT NULL,
 "pedidoHash" char(64) NOT NULL CHECK("pedidoHash" ~ '^[a-f0-9]{64}$'),"criadoEm" timestamptz(3) NOT NULL DEFAULT clock_timestamp(),
 UNIQUE("cobrancaId",versao),UNIQUE("clinicaId","autorId","chavePedido")
);
CREATE INDEX "ComposicaoRateioMensalidade_clinicaId_cobrancaId_versao_idx" ON "ComposicaoRateioMensalidade"("clinicaId","cobrancaId",versao);
CREATE FUNCTION proteger_composicao_rateio_mensal() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE anterior record; esperado jsonb;
BEGIN
 IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'Composicao mensal imutavel'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('recebiveis:'||NEW."clinicaId"::text,0));
 IF NOT EXISTS(SELECT 1 FROM "Usuario" u JOIN "Clinica" c ON c.id=u."clinicaId" AND c.ativa
 JOIN "UsuarioPerfil" up ON up."usuarioId"=u.id JOIN "Perfil" p ON p.id=up."perfilId" AND p.codigo='admin'
 WHERE u.id=NEW."autorId" AND u."clinicaId"=NEW."clinicaId" AND u.ativo AND u."desativadoEm" IS NULL)
 THEN RAISE EXCEPTION 'Composicao exige admin atual da clinica'; END IF;
 SELECT * INTO anterior FROM "ComposicaoRateioMensalidade" WHERE "cobrancaId"=NEW."cobrancaId" ORDER BY versao DESC LIMIT 1;
 IF anterior.versao=2147483647 THEN RAISE EXCEPTION 'Limite de versao mensal'; END IF;
 IF NEW."anteriorId" IS DISTINCT FROM anterior.id OR NEW.versao<>COALESCE(anterior.versao,0)+1
 THEN RAISE EXCEPTION 'Revisao anterior de composicao divergente'; END IF;
 esperado=montar_composicao_rateio_mensal(NEW."clinicaId",NEW."cobrancaId",NEW."condicoesId",NEW.decisoes);
 IF NEW."fonteHash" IS DISTINCT FROM assinatura_fonte_composicao_mensal(NEW."clinicaId",NEW."cobrancaId")
 THEN RAISE EXCEPTION 'Assinatura de fonte mensal divergente'; END IF;
 IF NEW."politicaId" IS DISTINCT FROM (esperado->>'politicaId')::uuid THEN RAISE EXCEPTION 'Politica mensal divergente'; END IF;
 IF NEW.snapshot IS DISTINCT FROM esperado OR NEW.assinatura IS DISTINCT FROM assinatura_composicao_rateio_mensal(esperado)
 THEN RAISE EXCEPTION 'Snapshot ou assinatura de composicao divergente'; END IF;
 IF anterior.assinatura=NEW.assinatura THEN RAISE EXCEPTION 'Composicao sem alteracao'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER "ComposicaoRateioMensalidade_proteger" BEFORE INSERT OR UPDATE OR DELETE ON "ComposicaoRateioMensalidade"
FOR EACH ROW EXECUTE FUNCTION proteger_composicao_rateio_mensal();
ALTER TABLE "EventoFinanceiro" DROP CONSTRAINT "EventoFinanceiro_recurso_check";
ALTER TABLE "EventoFinanceiro" ADD CONSTRAINT "EventoFinanceiro_recurso_check" CHECK (
 recurso IN ('regra_preco','snapshot_preco','cobranca','pagamento','estorno_pagamento','pacote',
 'mensalidade','competencia_mensalidade','origem_sessao','ajuste_origem_mensal','compensacao_mensal',
 'ajuste_origem_avulsa','compensacao_avulsa','aprovar_cancel_avulsa','cancelamento_avulsa',
 'aprov_cancel_recebida','cancel_avulsa_recebida','processamento_sessao','politica_faturamento',
 'despesa','liquidacao_despesa','caixa_diario','fechamento_caixa','ajuste_fechamento','apuracao_repasse','liquidacao_repasse','politica_rateio_repasse','composicao_rateio_pacote','apuracao_rateio_pacote','condicoes_repasse_mensal','composicao_rateio_mensal')
);

CREATE FUNCTION auditar_composicao_rateio_mensal() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM "EventoFinanceiro" e WHERE e.recurso='composicao_rateio_mensal' AND e.acao='criar'
 AND e."registroId"=NEW.id AND e."clinicaId"=NEW."clinicaId" AND e."atorId"=NEW."autorId"
 AND e."correlacaoId"=NEW."chavePedido" AND e.xmin::text=(txid_current()%4294967296)::text)
 THEN RAISE EXCEPTION 'Composicao exige auditoria nova'; END IF;
 RETURN NEW;
END $$;
CREATE CONSTRAINT TRIGGER "ComposicaoRateioMensalidade_auditoria" AFTER INSERT ON "ComposicaoRateioMensalidade"
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION auditar_composicao_rateio_mensal();
