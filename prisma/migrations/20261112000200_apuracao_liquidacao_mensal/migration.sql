CREATE TABLE "ApuracaoRateioMensalidade" (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),"clinicaId" uuid NOT NULL REFERENCES "Clinica"(id),
 "cobrancaId" uuid NOT NULL REFERENCES "Cobranca"(id),"composicaoId" uuid NOT NULL REFERENCES "ComposicaoRateioMensalidade"(id),
 versao integer NOT NULL CHECK(versao>=1),"anteriorId" uuid UNIQUE REFERENCES "ApuracaoRateioMensalidade"(id),
 transicao jsonb NOT NULL,"assinaturaConferida" char(64) NOT NULL CHECK("assinaturaConferida" ~ '^[a-f0-9]{64}$'),
 "autorId" uuid NOT NULL,"chavePedido" uuid NOT NULL,"pedidoHash" char(64) NOT NULL CHECK("pedidoHash" ~ '^[a-f0-9]{64}$'),
 "criadoEm" timestamptz(3) NOT NULL DEFAULT clock_timestamp(),
 UNIQUE("cobrancaId",versao),UNIQUE("clinicaId","autorId","chavePedido")
);
CREATE INDEX "ApuracaoRateioMensalidade_clinicaId_cobrancaId_versao_idx" ON "ApuracaoRateioMensalidade"("clinicaId","cobrancaId",versao);

-- Maiores médias com bases mensais explícitas; laço limitado ao número de unidades.
CREATE FUNCTION posicoes_composicao_rateio_mensal(s jsonb) RETURNS jsonb LANGUAGE plpgsql IMMUTABLE AS $$
DECLARE unidades jsonb[]; bases bigint[]='{}'; alocados bigint[]='{}'; n integer; i integer; melhor integer;
 total bigint; recebido bigint; restante bigint; u jsonb; direito bigint; saida jsonb='[]';
BEGIN
 IF s IS NULL THEN RETURN '[]'::jsonb; END IF;
 SELECT array_agg(value ORDER BY (value->>'id')::uuid) INTO unidades FROM jsonb_array_elements(s->'unidades');
 n=cardinality(unidades); total=(s->'condicoes'->'orcamento'->>'baseTotalCentavos')::bigint; recebido=(s->>'recebidoCentavos')::bigint;
 IF n IS NULL OR n NOT BETWEEN 1 AND 1000 OR total<=0 OR recebido NOT BETWEEN 0 AND total THEN RAISE EXCEPTION 'Composicao mensal de apuracao invalida'; END IF;
 restante=recebido;
 FOR i IN 1..n LOOP
  bases[i]=(unidades[i]->>'baseCentavos')::bigint;
  alocados[i]=(recebido*bases[i])/total; restante=restante-alocados[i];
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

CREATE FUNCTION transicao_apuracao_rateio_mensal(antes jsonb, atual jsonb) RETURNS jsonb LANGUAGE sql IMMUTABLE AS $$
 WITH anteriores AS (SELECT * FROM jsonb_array_elements(posicoes_composicao_rateio_mensal(antes))),
 atuais AS (SELECT * FROM jsonb_array_elements(posicoes_composicao_rateio_mensal(atual))),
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
 SELECT jsonb_build_object('clinicaId',atual->'condicoes'->'origem'->>'clinicaId','cobrancaId',atual->'condicoes'->'origem'->>'cobrancaId','competenciaId',atual->'condicoes'->'origem'->>'competenciaId',
  'recebidoAnteriorCentavos',COALESCE((antes->>'recebidoCentavos')::bigint,0),'recebidoAtualCentavos',(atual->>'recebidoCentavos')::bigint,
  'direitoAnteriorCentavos',t.anterior,'direitoAtualCentavos',t.novo,'movimentoCentavos',t.novo-t.anterior,
  'unidades',(SELECT COALESCE(jsonb_agg(jsonb_build_object('unidadeId',unidade,'profissionalId',profissional,'direitoAnteriorCentavos',anterior,'direitoAtualCentavos',novo,'movimentoCentavos',novo-anterior) ORDER BY unidade::uuid,profissional::uuid),'[]'::jsonb) FROM unidades),
  'profissionais',(SELECT COALESCE(jsonb_agg(jsonb_build_object('profissionalId',profissional,'direitoAnteriorCentavos',anterior,'direitoAtualCentavos',novo,'movimentoCentavos',novo-anterior) ORDER BY profissional::uuid),'[]'::jsonb) FROM profissionais)) FROM totais t;
$$;
CREATE FUNCTION base_apuracao_rateio_mensal(cid uuid, cob uuid)
RETURNS TABLE ("composicaoId" uuid,"anteriorId" uuid,transicao jsonb,"assinaturaConferida" text)
LANGUAGE plpgsql AS $$
DECLARE composicao "ComposicaoRateioMensalidade"%ROWTYPE; ultima "ApuracaoRateioMensalidade"%ROWTYPE;
 esperado jsonb; snapshot_anterior jsonb; resultado jsonb;
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('recebiveis:'||cid::text,0));
 SELECT * INTO composicao FROM "ComposicaoRateioMensalidade" WHERE "clinicaId"=cid AND "cobrancaId"=cob ORDER BY versao DESC LIMIT 1;
 IF composicao.id IS NULL THEN RETURN; END IF;
 BEGIN
  esperado=montar_composicao_rateio_mensal(cid,cob,composicao."condicoesId",composicao.decisoes);
 EXCEPTION WHEN raise_exception THEN RETURN;
 END;
 IF esperado IS DISTINCT FROM composicao.snapshot OR composicao."fonteHash" IS DISTINCT FROM assinatura_fonte_composicao_mensal(cid,cob)
 OR composicao.assinatura IS DISTINCT FROM assinatura_composicao_rateio_mensal(esperado) THEN RETURN; END IF;
 SELECT * INTO ultima FROM "ApuracaoRateioMensalidade" WHERE "clinicaId"=cid AND "cobrancaId"=cob ORDER BY versao DESC LIMIT 1;
 IF ultima.id IS NOT NULL THEN
  SELECT snapshot INTO snapshot_anterior FROM "ComposicaoRateioMensalidade" WHERE id=ultima."composicaoId" AND "clinicaId"=cid AND "cobrancaId"=cob;
  IF snapshot_anterior IS NULL THEN RAISE EXCEPTION 'Posicao anterior de mensal inconsistente'; END IF;
 END IF;
 resultado=transicao_apuracao_rateio_mensal(snapshot_anterior,composicao.snapshot);
 RETURN QUERY SELECT composicao.id,ultima.id,resultado,
  encode(sha256(convert_to(jsonb_build_array(cid,cob,composicao.id,ultima.id,resultado)::text,'UTF8')),'hex');
END $$;
CREATE FUNCTION proteger_apuracao_rateio_mensal() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE base record; anterior "ApuracaoRateioMensalidade"%ROWTYPE;
BEGIN
 IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'Apuracao de mensal imutavel'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('recebiveis:'||NEW."clinicaId"::text,0));
 IF NOT EXISTS(SELECT 1 FROM "Usuario" u JOIN "Clinica" c ON c.id=u."clinicaId" AND c.ativa
 JOIN "UsuarioPerfil" up ON up."usuarioId"=u.id JOIN "Perfil" p ON p.id=up."perfilId" AND p.codigo IN('admin','financeiro')
 WHERE u.id=NEW."autorId" AND u."clinicaId"=NEW."clinicaId" AND u.ativo AND u."desativadoEm" IS NULL)
 THEN RAISE EXCEPTION 'Autor de apuracao de mensal sem permissao'; END IF;
 SELECT * INTO base FROM base_apuracao_rateio_mensal(NEW."clinicaId",NEW."cobrancaId");
 IF NOT FOUND THEN RAISE EXCEPTION 'Composicao aprovada atual de mensal indisponivel'; END IF;
 IF (NEW."composicaoId",NEW."anteriorId",NEW.transicao,NEW."assinaturaConferida")
 IS DISTINCT FROM (base."composicaoId",base."anteriorId",base.transicao,base."assinaturaConferida")
 THEN RAISE EXCEPTION 'Posicoes ou assinatura de mensal divergentes'; END IF;
 SELECT * INTO anterior FROM "ApuracaoRateioMensalidade" WHERE "cobrancaId"=NEW."cobrancaId" ORDER BY versao DESC LIMIT 1;
 IF anterior.versao=2147483647 THEN RAISE EXCEPTION 'Limite de versao de apuracao'; END IF;
 IF NEW.versao<>COALESCE(anterior.versao,0)+1 OR NEW."anteriorId" IS DISTINCT FROM anterior.id
 THEN RAISE EXCEPTION 'Sequencia de apuracao de mensal divergente'; END IF;
 IF anterior."composicaoId"=NEW."composicaoId" THEN RAISE EXCEPTION 'Composicao ja apurada'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER "ApuracaoRateioMensalidade_proteger" BEFORE INSERT OR UPDATE OR DELETE ON "ApuracaoRateioMensalidade"
FOR EACH ROW EXECUTE FUNCTION proteger_apuracao_rateio_mensal();

ALTER TABLE "EventoFinanceiro" DROP CONSTRAINT "EventoFinanceiro_recurso_check";
ALTER TABLE "EventoFinanceiro" ADD CONSTRAINT "EventoFinanceiro_recurso_check" CHECK (
 recurso IN ('regra_preco','snapshot_preco','cobranca','pagamento','estorno_pagamento','pacote',
 'mensalidade','competencia_mensalidade','origem_sessao','ajuste_origem_mensal','compensacao_mensal',
 'ajuste_origem_avulsa','compensacao_avulsa','aprovar_cancel_avulsa','cancelamento_avulsa',
 'aprov_cancel_recebida','cancel_avulsa_recebida','processamento_sessao','politica_faturamento',
 'despesa','liquidacao_despesa','caixa_diario','fechamento_caixa','ajuste_fechamento','apuracao_repasse','liquidacao_repasse','politica_rateio_repasse','composicao_rateio_pacote','apuracao_rateio_pacote','condicoes_repasse_mensal','composicao_rateio_mensal','apuracao_rateio_mensal','documento_recibo')
);

CREATE FUNCTION auditar_apuracao_rateio_mensal() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM "EventoFinanceiro" e WHERE e.recurso='apuracao_rateio_mensal' AND e.acao='criar'
 AND e."registroId"=NEW.id AND e."clinicaId"=NEW."clinicaId" AND e."atorId"=NEW."autorId"
 AND e."correlacaoId"=NEW."chavePedido" AND e.xmin::text=(txid_current()%4294967296)::text)
 THEN RAISE EXCEPTION 'Apuracao de mensal exige auditoria nova'; END IF;
 RETURN NEW;
END $$;
CREATE CONSTRAINT TRIGGER "ApuracaoRateioMensalidade_auditoria" AFTER INSERT ON "ApuracaoRateioMensalidade"
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION auditar_apuracao_rateio_mensal();

CREATE FUNCTION assinatura_posicao_repasse_mensal(aid uuid,comp uuid,assinatura text) RETURNS text LANGUAGE sql IMMUTABLE STRICT AS $$
 SELECT encode(sha256(convert_to(jsonb_build_array('mensalidade',aid,comp,assinatura)::text,'UTF8')),'hex');
$$;
CREATE FUNCTION assinatura_atual_posicao_mensal(cid uuid,cob uuid,aid uuid) RETURNS text LANGUAGE plpgsql AS $$
DECLARE c "ComposicaoRateioMensalidade"%ROWTYPE; esperado jsonb;
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('recebiveis:'||cid::text,0));
 SELECT * INTO c FROM "ComposicaoRateioMensalidade" WHERE "clinicaId"=cid AND "cobrancaId"=cob ORDER BY versao DESC LIMIT 1;
 IF c.id IS NULL OR EXISTS(SELECT 1 FROM "ApuracaoRepasse" a WHERE a."clinicaId"=cid AND a."cobrancaId"=cob)
 OR EXISTS(SELECT 1 FROM "ApuracaoRateioPacote" a WHERE a."clinicaId"=cid AND a."cobrancaId"=cob) THEN RETURN NULL; END IF;
 BEGIN esperado=montar_composicao_rateio_mensal(cid,cob,c."condicoesId",c.decisoes);
 EXCEPTION WHEN raise_exception THEN RETURN NULL; END;
 IF esperado IS DISTINCT FROM c.snapshot OR c."fonteHash" IS DISTINCT FROM assinatura_fonte_composicao_mensal(cid,cob)
 OR c.assinatura IS DISTINCT FROM assinatura_composicao_rateio_mensal(esperado) THEN RETURN NULL; END IF;
 RETURN assinatura_posicao_repasse_mensal(aid,c.id,c.assinatura);
END $$;
CREATE FUNCTION posicoes_liquidacao_repasse_com_mensalidade(cid uuid,prof uuid)
RETURNS TABLE("clinicaId" uuid,"profissionalId" uuid,"cobrancaId" uuid,"apuracaoId" uuid,"versaoApuracao" integer,
 "assinaturaApuracao" text,"assinaturaAtual" text,"comissaoTotalCentavos" integer,"direitoCentavos" integer,
 "alocadoLiquidacoesCentavos" bigint,origem text,"limiteHistoricoComissaoCentavos" integer)
LANGUAGE sql VOLATILE AS $$
 WITH mensais AS(
 SELECT DISTINCT ON(a."cobrancaId") a.* FROM "ApuracaoRateioMensalidade" a WHERE a."clinicaId"=cid ORDER BY a."cobrancaId",a.versao DESC
 ), alocados AS(
 SELECT x."cobrancaId",sum(x."saldoCentavos")::bigint total FROM "LiquidacaoRepasse" l CROSS JOIN LATERAL jsonb_to_recordset(l.itens) x("cobrancaId" uuid,"saldoCentavos" integer,origem text)
 WHERE l."clinicaId"=cid AND l."profissionalId"=prof AND x.origem='mensalidade' GROUP BY x."cobrancaId"
 ), todas AS MATERIALIZED(
 SELECT p."clinicaId",p."profissionalId",p."cobrancaId",p."apuracaoId",p."versaoApuracao",p."assinaturaApuracao",
 CASE WHEN EXISTS(SELECT 1 FROM "ApuracaoRateioMensalidade" h WHERE h."clinicaId"=cid AND h."cobrancaId"=p."cobrancaId") THEN NULL ELSE p."assinaturaAtual" END AS "assinaturaAtual",
 p."comissaoTotalCentavos",p."direitoCentavos",p."alocadoLiquidacoesCentavos",p.origem,NULL::integer AS "limiteHistoricoComissaoCentavos"
 FROM posicoes_liquidacao_repasse_fontes(cid,prof) p
 UNION ALL
 SELECT cid,prof,a."cobrancaId",a.id,a.versao,
 assinatura_posicao_repasse_mensal(a.id,c.id,c.assinatura),assinatura_atual_posicao_mensal(cid,a."cobrancaId",a.id),
 (c.snapshot->'condicoes'->'orcamento'->>'comissaoTotalCentavos')::integer,COALESCE(p."direitoAtualCentavos",0),COALESCE(x.total,0),'mensalidade',
 (SELECT max((hc.snapshot->'condicoes'->'orcamento'->>'comissaoTotalCentavos')::integer) FROM "ApuracaoRateioMensalidade" h JOIN "ComposicaoRateioMensalidade" hc ON hc.id=h."composicaoId" AND hc."clinicaId"=cid AND hc."cobrancaId"=h."cobrancaId" WHERE h."clinicaId"=cid AND h."cobrancaId"=a."cobrancaId")
 FROM mensais a JOIN "ComposicaoRateioMensalidade" c ON c.id=a."composicaoId" AND c."clinicaId"=cid AND c."cobrancaId"=a."cobrancaId"
 LEFT JOIN LATERAL(SELECT * FROM jsonb_to_recordset(a.transicao->'profissionais') r("profissionalId" uuid,"direitoAtualCentavos" integer) WHERE r."profissionalId"=prof) p ON true
 LEFT JOIN alocados x ON x."cobrancaId"=a."cobrancaId"
 WHERE p."profissionalId" IS NOT NULL OR x.total IS NOT NULL OR EXISTS(
 SELECT 1 FROM "ApuracaoRateioMensalidade" h CROSS JOIN LATERAL jsonb_to_recordset(h.transicao->'profissionais') r("profissionalId" uuid)
 WHERE h."clinicaId"=cid AND h."cobrancaId"=a."cobrancaId" AND r."profissionalId"=prof)
 )
 SELECT * FROM todas WHERE "direitoCentavos"<>"alocadoLiquidacoesCentavos" OR "assinaturaApuracao" IS DISTINCT FROM "assinaturaAtual" ORDER BY "cobrancaId",origem LIMIT 1001;
$$;
CREATE OR REPLACE FUNCTION posicoes_liquidacao_repasse(cid uuid,prof uuid)
RETURNS TABLE("clinicaId" uuid,"profissionalId" uuid,"cobrancaId" uuid,"apuracaoId" uuid,"versaoApuracao" integer,
 "assinaturaApuracao" text,"assinaturaAtual" text,"comissaoTotalCentavos" integer,"direitoCentavos" integer,"alocadoLiquidacoesCentavos" bigint)
LANGUAGE sql VOLATILE AS $$
 SELECT p."clinicaId",p."profissionalId",p."cobrancaId",p."apuracaoId",p."versaoApuracao",p."assinaturaApuracao",p."assinaturaAtual",p."comissaoTotalCentavos",p."direitoCentavos",p."alocadoLiquidacoesCentavos" FROM posicoes_liquidacao_repasse_com_mensalidade(cid,prof) p;
$$;

CREATE OR REPLACE FUNCTION saldo_liquidacao_repasse(cid uuid, prof uuid)
RETURNS TABLE(posicoes jsonb,itens jsonb,creditos bigint,ajustes bigint,liquido bigint,
 assinatura text,"anteriorId" uuid,"versaoAnterior" integer,quantidade integer,incompativel boolean,desatualizada boolean)
LANGUAGE sql VOLATILE AS $$
 WITH p AS MATERIALIZED(SELECT *,"direitoCentavos"::bigint-"alocadoLiquidacoesCentavos" saldo FROM posicoes_liquidacao_repasse_com_mensalidade(cid,prof)),
 anterior AS(SELECT l.id,l.versao FROM "LiquidacaoRepasse" l WHERE l."clinicaId"=cid AND l."profissionalId"=prof ORDER BY l.versao DESC LIMIT 1),
 totais AS(SELECT
 COALESCE(jsonb_agg(jsonb_build_object('clinicaId',p."clinicaId",'profissionalId',p."profissionalId",'cobrancaId',p."cobrancaId",'apuracaoId',p."apuracaoId",'versaoApuracao',p."versaoApuracao",'assinaturaApuracao',p."assinaturaApuracao",'assinaturaAtual',p."assinaturaAtual",'comissaoTotalCentavos',p."comissaoTotalCentavos",'direitoCentavos',p."direitoCentavos",'alocadoLiquidacoesCentavos',p."alocadoLiquidacoesCentavos")
 || CASE WHEN p.origem='mensalidade' THEN jsonb_build_object('origem','mensalidade','limiteHistoricoComissaoCentavos',p."limiteHistoricoComissaoCentavos") WHEN p.origem='pacote' THEN jsonb_build_object('origem','pacote') ELSE '{}'::jsonb END ORDER BY p."cobrancaId",p.origem),'[]'::jsonb) posicoes,
 COALESCE(jsonb_agg(jsonb_build_object('cobrancaId',p."cobrancaId",'apuracaoId',p."apuracaoId",'versaoApuracao',p."versaoApuracao",'direitoCentavos',p."direitoCentavos",'alocadoLiquidacoesCentavos',p."alocadoLiquidacoesCentavos",'saldoCentavos',p.saldo)
 || CASE WHEN p.origem IN('pacote','mensalidade') THEN jsonb_build_object('origem',p.origem) ELSE '{}'::jsonb END ORDER BY p."cobrancaId",p.origem) FILTER(WHERE p.saldo<>0),'[]'::jsonb) itens,
 COALESCE(sum(p.saldo) FILTER(WHERE p.saldo>0),0)::bigint creditos,
 COALESCE(-sum(p.saldo) FILTER(WHERE p.saldo<0),0)::bigint ajustes,
 count(*)::integer quantidade,
 (COALESCE(bool_or(p."assinaturaAtual" IS NULL OR p."direitoCentavos"<0 OR p."direitoCentavos">p."comissaoTotalCentavos" OR p."alocadoLiquidacoesCentavos"<0 OR p."alocadoLiquidacoesCentavos">COALESCE(p."limiteHistoricoComissaoCentavos",p."comissaoTotalCentavos")),false)
 OR count(*)<>count(DISTINCT p."cobrancaId") OR count(*)<>count(DISTINCT p."apuracaoId")) incompativel,
 COALESCE(bool_or(p."assinaturaAtual" IS NOT NULL AND p."assinaturaAtual"<>p."assinaturaApuracao"),false) desatualizada FROM p)
 SELECT t.posicoes,t.itens,t.creditos,t.ajustes,t.creditos-t.ajustes,
 encode(sha256(convert_to(jsonb_build_array(cid,prof,(SELECT id FROM anterior),t.posicoes)::text,'UTF8')),'hex'),
 (SELECT id FROM anterior),COALESCE((SELECT versao FROM anterior),0),t.quantidade,t.incompativel,t.desatualizada FROM totais t;
$$;
