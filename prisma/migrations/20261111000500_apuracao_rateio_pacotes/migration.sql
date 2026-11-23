CREATE TABLE "ApuracaoRateioPacote" (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),"clinicaId" uuid NOT NULL REFERENCES "Clinica"(id),
 "cobrancaId" uuid NOT NULL REFERENCES "Cobranca"(id),"composicaoId" uuid NOT NULL REFERENCES "ComposicaoRateioPacote"(id),
 versao integer NOT NULL CHECK(versao>=1),"anteriorId" uuid UNIQUE REFERENCES "ApuracaoRateioPacote"(id),
 transicao jsonb NOT NULL,"assinaturaConferida" char(64) NOT NULL CHECK("assinaturaConferida" ~ '^[a-f0-9]{64}$'),
 "autorId" uuid NOT NULL,"chavePedido" uuid NOT NULL,"pedidoHash" char(64) NOT NULL CHECK("pedidoHash" ~ '^[a-f0-9]{64}$'),
 "criadoEm" timestamptz(3) NOT NULL DEFAULT clock_timestamp(),
 UNIQUE("cobrancaId",versao),UNIQUE("clinicaId","autorId","chavePedido")
);
CREATE INDEX "ApuracaoRateioPacote_clinicaId_cobrancaId_versao_idx" ON "ApuracaoRateioPacote"("clinicaId","cobrancaId",versao);

-- As unidades de um pacote suportado têm a mesma base. O prefixo de maiores médias
-- distribui recebido/N e um centavo adicional pelos menores UUIDs, sem laço monetário.
CREATE FUNCTION posicoes_composicao_rateio_pacote(s jsonb) RETURNS jsonb LANGUAGE sql IMMUTABLE AS $$
 WITH ordenadas AS (
  SELECT u, row_number() OVER(ORDER BY (u->>'id')::uuid) ordem,
   jsonb_array_length(s->'unidades')::bigint quantidade,
   (s->>'recebidoCentavos')::bigint recebido
  FROM jsonb_array_elements(COALESCE(s->'unidades','[]'::jsonb)) u
 ), recebimentos AS (
  SELECT u, recebido/quantidade+CASE WHEN ordem<=recebido%quantidade THEN 1 ELSE 0 END recebido FROM ordenadas
 )
 SELECT COALESCE(jsonb_agg(jsonb_build_object('unidadeId',u->>'id','profissionalId',u->>'profissionalId',
  'direitoCentavos',CASE WHEN (u->>'elegivel')::boolean AND u->>'profissionalId' IS NOT NULL
   THEN (2*(u->>'comissaoCentavos')::bigint*recebido+(u->>'baseCentavos')::bigint)/(2*(u->>'baseCentavos')::bigint)
   ELSE 0 END) ORDER BY (u->>'id')::uuid),'[]'::jsonb) FROM recebimentos;
$$;
CREATE FUNCTION transicao_apuracao_rateio_pacote(antes jsonb, atual jsonb) RETURNS jsonb LANGUAGE sql IMMUTABLE AS $$
 WITH anteriores AS (SELECT * FROM jsonb_array_elements(posicoes_composicao_rateio_pacote(antes))),
 atuais AS (SELECT * FROM jsonb_array_elements(posicoes_composicao_rateio_pacote(atual))),
 uniao AS (
  SELECT value->>'unidadeId' unidade,value->>'profissionalId' profissional,(value->>'direitoCentavos')::bigint anterior,0::bigint novo FROM anteriores
  UNION ALL SELECT value->>'unidadeId',value->>'profissionalId',0::bigint,(value->>'direitoCentavos')::bigint FROM atuais
 ), unidades AS (
  SELECT unidade,profissional,sum(anterior)::bigint anterior,sum(novo)::bigint novo FROM uniao WHERE profissional IS NOT NULL GROUP BY unidade,profissional
 ), profissionais AS (
  SELECT profissional,sum(anterior)::bigint anterior,sum(novo)::bigint novo FROM unidades GROUP BY profissional
 ), totais AS (
  SELECT COALESCE(sum(anterior),0)::bigint anterior,COALESCE(sum(novo),0)::bigint novo FROM unidades
 )
 SELECT jsonb_build_object('clinicaId',atual->>'clinicaId','cobrancaId',atual->>'cobrancaId','pacoteId',atual->>'pacoteId',
  'recebidoAnteriorCentavos',COALESCE((antes->>'recebidoCentavos')::bigint,0),'recebidoAtualCentavos',(atual->>'recebidoCentavos')::bigint,
  'direitoAnteriorCentavos',t.anterior,'direitoAtualCentavos',t.novo,'movimentoCentavos',t.novo-t.anterior,
  'unidades',(SELECT COALESCE(jsonb_agg(jsonb_build_object('unidadeId',unidade,'profissionalId',profissional,'direitoAnteriorCentavos',anterior,'direitoAtualCentavos',novo,'movimentoCentavos',novo-anterior) ORDER BY unidade::uuid,profissional::uuid),'[]'::jsonb) FROM unidades),
  'profissionais',(SELECT COALESCE(jsonb_agg(jsonb_build_object('profissionalId',profissional,'direitoAnteriorCentavos',anterior,'direitoAtualCentavos',novo,'movimentoCentavos',novo-anterior) ORDER BY profissional::uuid),'[]'::jsonb) FROM profissionais)) FROM totais t;
$$;
CREATE FUNCTION base_apuracao_rateio_pacote(cid uuid, cob uuid)
RETURNS TABLE ("composicaoId" uuid,"anteriorId" uuid,transicao jsonb,"assinaturaConferida" text)
LANGUAGE plpgsql AS $$
DECLARE composicao "ComposicaoRateioPacote"%ROWTYPE; ultima "ApuracaoRateioPacote"%ROWTYPE;
 esperado jsonb; snapshot_anterior jsonb; resultado jsonb;
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('recebiveis:'||cid::text,0));
 SELECT * INTO composicao FROM "ComposicaoRateioPacote" WHERE "clinicaId"=cid AND "cobrancaId"=cob ORDER BY versao DESC LIMIT 1;
 IF composicao.id IS NULL THEN RETURN; END IF;
 BEGIN
  esperado=montar_composicao_rateio_pacote(cid,cob,composicao."politicaId",composicao.decisoes);
 EXCEPTION WHEN raise_exception THEN RETURN;
 END;
 IF esperado<>composicao.snapshot THEN RETURN; END IF;
 SELECT * INTO ultima FROM "ApuracaoRateioPacote" WHERE "clinicaId"=cid AND "cobrancaId"=cob ORDER BY versao DESC LIMIT 1;
 IF ultima.id IS NOT NULL THEN
  SELECT snapshot INTO snapshot_anterior FROM "ComposicaoRateioPacote" WHERE id=ultima."composicaoId" AND "clinicaId"=cid AND "cobrancaId"=cob;
  IF snapshot_anterior IS NULL THEN RAISE EXCEPTION 'Posicao anterior de pacote inconsistente'; END IF;
 END IF;
 resultado=transicao_apuracao_rateio_pacote(snapshot_anterior,composicao.snapshot);
 RETURN QUERY SELECT composicao.id,ultima.id,resultado,
  encode(sha256(convert_to(jsonb_build_array(cid,cob,composicao.id,ultima.id,resultado)::text,'UTF8')),'hex');
END $$;
CREATE FUNCTION proteger_apuracao_rateio_pacote() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE base record; anterior "ApuracaoRateioPacote"%ROWTYPE;
BEGIN
 IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'Apuracao de pacote imutavel'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('recebiveis:'||NEW."clinicaId"::text,0));
 IF NOT EXISTS(SELECT 1 FROM "Usuario" u JOIN "Clinica" c ON c.id=u."clinicaId" AND c.ativa
 JOIN "UsuarioPerfil" up ON up."usuarioId"=u.id JOIN "Perfil" p ON p.id=up."perfilId" AND p.codigo IN('admin','financeiro')
 WHERE u.id=NEW."autorId" AND u."clinicaId"=NEW."clinicaId" AND u.ativo AND u."desativadoEm" IS NULL)
 THEN RAISE EXCEPTION 'Autor de apuracao de pacote sem permissao'; END IF;
 SELECT * INTO base FROM base_apuracao_rateio_pacote(NEW."clinicaId",NEW."cobrancaId");
 IF NOT FOUND THEN RAISE EXCEPTION 'Composicao aprovada atual de pacote indisponivel'; END IF;
 IF (NEW."composicaoId",NEW."anteriorId",NEW.transicao,NEW."assinaturaConferida")
 IS DISTINCT FROM (base."composicaoId",base."anteriorId",base.transicao,base."assinaturaConferida")
 THEN RAISE EXCEPTION 'Posicoes ou assinatura de pacote divergentes'; END IF;
 SELECT * INTO anterior FROM "ApuracaoRateioPacote" WHERE "cobrancaId"=NEW."cobrancaId" ORDER BY versao DESC LIMIT 1;
 IF anterior.versao=2147483647 THEN RAISE EXCEPTION 'Limite de versao de apuracao'; END IF;
 IF NEW.versao<>COALESCE(anterior.versao,0)+1 OR NEW."anteriorId" IS DISTINCT FROM anterior.id
 THEN RAISE EXCEPTION 'Sequencia de apuracao de pacote divergente'; END IF;
 IF anterior."composicaoId"=NEW."composicaoId" THEN RAISE EXCEPTION 'Composicao ja apurada'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER "ApuracaoRateioPacote_proteger" BEFORE INSERT OR UPDATE OR DELETE ON "ApuracaoRateioPacote"
FOR EACH ROW EXECUTE FUNCTION proteger_apuracao_rateio_pacote();

ALTER TABLE "EventoFinanceiro" DROP CONSTRAINT "EventoFinanceiro_recurso_check";
ALTER TABLE "EventoFinanceiro" ADD CONSTRAINT "EventoFinanceiro_recurso_check" CHECK (
 recurso IN ('regra_preco','snapshot_preco','cobranca','pagamento','estorno_pagamento','pacote',
 'mensalidade','competencia_mensalidade','origem_sessao','ajuste_origem_mensal','compensacao_mensal',
 'ajuste_origem_avulsa','compensacao_avulsa','aprovar_cancel_avulsa','cancelamento_avulsa',
 'aprov_cancel_recebida','cancel_avulsa_recebida','processamento_sessao','politica_faturamento',
 'despesa','liquidacao_despesa','caixa_diario','fechamento_caixa','ajuste_fechamento','apuracao_repasse','liquidacao_repasse','politica_rateio_repasse','composicao_rateio_pacote','apuracao_rateio_pacote')
);

CREATE FUNCTION auditar_apuracao_rateio_pacote() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM "EventoFinanceiro" e WHERE e.recurso='apuracao_rateio_pacote' AND e.acao='criar'
 AND e."registroId"=NEW.id AND e."clinicaId"=NEW."clinicaId" AND e."atorId"=NEW."autorId"
 AND e."correlacaoId"=NEW."chavePedido" AND e.xmin::text=(txid_current()%4294967296)::text)
 THEN RAISE EXCEPTION 'Apuracao de pacote exige auditoria nova'; END IF;
 RETURN NEW;
END $$;
CREATE CONSTRAINT TRIGGER "ApuracaoRateioPacote_auditoria" AFTER INSERT ON "ApuracaoRateioPacote"
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION auditar_apuracao_rateio_pacote();
