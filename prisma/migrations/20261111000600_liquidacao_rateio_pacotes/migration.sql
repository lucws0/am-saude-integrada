-- A assinatura de uma posição de pacote vincula a apuração e a composição.
-- Não reutiliza a assinatura da próxima transição, que muda após gravar a apuração.
CREATE FUNCTION assinatura_posicao_repasse_pacote(aid uuid, comp uuid, assinatura text)
RETURNS text LANGUAGE sql IMMUTABLE STRICT AS $$
 SELECT encode(sha256(convert_to(jsonb_build_array('pacote',aid,comp,assinatura)::text,'UTF8')),'hex');
$$;
CREATE FUNCTION assinatura_atual_posicao_pacote(cid uuid, cob uuid, aid uuid)
RETURNS text LANGUAGE plpgsql AS $$
DECLARE c "ComposicaoRateioPacote"%ROWTYPE; esperado jsonb;
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('recebiveis:'||cid::text,0));
 SELECT * INTO c FROM "ComposicaoRateioPacote" WHERE "clinicaId"=cid AND "cobrancaId"=cob ORDER BY versao DESC LIMIT 1;
 IF c.id IS NULL OR EXISTS(SELECT 1 FROM "ApuracaoRepasse" a WHERE a."clinicaId"=cid AND a."cobrancaId"=cob) THEN RETURN NULL; END IF;
 BEGIN
  esperado=montar_composicao_rateio_pacote(cid,cob,c."politicaId",c.decisoes);
 EXCEPTION WHEN raise_exception THEN RETURN NULL;
 END;
 IF esperado<>c.snapshot THEN RETURN NULL; END IF;
 RETURN assinatura_posicao_repasse_pacote(aid,c.id,c.assinatura);
END $$;

CREATE FUNCTION posicoes_liquidacao_repasse_fontes(cid uuid, prof uuid)
RETURNS TABLE("clinicaId" uuid,"profissionalId" uuid,"cobrancaId" uuid,"apuracaoId" uuid,"versaoApuracao" integer,
 "assinaturaApuracao" text,"assinaturaAtual" text,"comissaoTotalCentavos" integer,"direitoCentavos" integer,
 "alocadoLiquidacoesCentavos" bigint,origem text)
LANGUAGE sql VOLATILE AS $$
 WITH avulsas AS (
  SELECT DISTINCT ON(a."cobrancaId") a.* FROM "ApuracaoRepasse" a
  WHERE a."clinicaId"=cid AND a."profissionalId"=prof ORDER BY a."cobrancaId",a.versao DESC
 ), pacotes AS (
  -- Escolher a última apuração da cobrança ANTES de selecionar o profissional.
  -- A posição atual pode não ter mais o profissional; a alocação anterior deve permanecer.
  SELECT DISTINCT ON(a."cobrancaId") a.* FROM "ApuracaoRateioPacote" a WHERE a."clinicaId"=cid
  ORDER BY a."cobrancaId",a.versao DESC
 ), alocados AS (
  SELECT x."cobrancaId",COALESCE(x.origem,'avulsa') origem,SUM(x."saldoCentavos")::bigint total
  FROM "LiquidacaoRepasse" l CROSS JOIN LATERAL jsonb_to_recordset(l.itens)
   x("cobrancaId" uuid,"saldoCentavos" integer,origem text)
  WHERE l."clinicaId"=cid AND l."profissionalId"=prof GROUP BY x."cobrancaId",COALESCE(x.origem,'avulsa')
 ), todas AS MATERIALIZED (
  SELECT cid clinica,prof profissional,a."cobrancaId" cobranca,a.id apuracao,a.versao,
   a."assinaturaConferida"::text assinatura,CASE WHEN EXISTS(SELECT 1 FROM "ApuracaoRateioPacote" h WHERE h."clinicaId"=cid AND h."cobrancaId"=a."cobrancaId") THEN NULL ELSE b."assinaturaConferida" END atual,
   a."comissaoTotalCentavos" comissao,a."direitoCentavos" direito,COALESCE(x.total,0)::bigint alocado,'avulsa'::text tipo
  FROM avulsas a LEFT JOIN alocados x ON x."cobrancaId"=a."cobrancaId" AND x.origem='avulsa'
  LEFT JOIN LATERAL base_apuracao_repasse(cid,a."cobrancaId") b ON true
  UNION ALL
  SELECT cid,prof,a."cobrancaId",a.id,a.versao,
   assinatura_posicao_repasse_pacote(a.id,c.id,c.assinatura),assinatura_atual_posicao_pacote(cid,a."cobrancaId",a.id),
   (c.snapshot->>'comissaoTotalCentavos')::integer,COALESCE(p."direitoAtualCentavos",0),COALESCE(x.total,0)::bigint,'pacote'::text
  FROM pacotes a JOIN "ComposicaoRateioPacote" c ON c.id=a."composicaoId" AND c."clinicaId"=cid AND c."cobrancaId"=a."cobrancaId"
  LEFT JOIN LATERAL (SELECT * FROM jsonb_to_recordset(a.transicao->'profissionais')
    r("profissionalId" uuid,"direitoAtualCentavos" integer) WHERE r."profissionalId"=prof) p ON true
  LEFT JOIN alocados x ON x."cobrancaId"=a."cobrancaId" AND x.origem='pacote'
  WHERE p."profissionalId" IS NOT NULL OR x.total IS NOT NULL OR EXISTS(
   SELECT 1 FROM "ApuracaoRateioPacote" h CROSS JOIN LATERAL jsonb_to_recordset(h.transicao->'profissionais') r("profissionalId" uuid)
   WHERE h."clinicaId"=cid AND h."cobrancaId"=a."cobrancaId" AND r."profissionalId"=prof)
 )
 SELECT clinica,profissional,cobranca,apuracao,versao,assinatura,atual,comissao,direito,alocado,tipo
 FROM todas WHERE direito<>alocado OR assinatura IS DISTINCT FROM atual ORDER BY cobranca,tipo LIMIT 1001;
$$;

-- Mantém a assinatura e as colunas do contrato SQL anterior.
CREATE OR REPLACE FUNCTION posicoes_liquidacao_repasse(cid uuid, prof uuid)
RETURNS TABLE("clinicaId" uuid,"profissionalId" uuid,"cobrancaId" uuid,"apuracaoId" uuid,"versaoApuracao" integer,
 "assinaturaApuracao" text,"assinaturaAtual" text,"comissaoTotalCentavos" integer,"direitoCentavos" integer,
 "alocadoLiquidacoesCentavos" bigint)
LANGUAGE sql VOLATILE AS $$
 SELECT p."clinicaId",p."profissionalId",p."cobrancaId",p."apuracaoId",p."versaoApuracao",p."assinaturaApuracao",p."assinaturaAtual",
 p."comissaoTotalCentavos",p."direitoCentavos",p."alocadoLiquidacoesCentavos" FROM posicoes_liquidacao_repasse_fontes(cid,prof) p;
$$;
CREATE OR REPLACE FUNCTION saldo_liquidacao_repasse(cid uuid, prof uuid)
RETURNS TABLE(posicoes jsonb,itens jsonb,creditos bigint,ajustes bigint,liquido bigint,
 assinatura text,"anteriorId" uuid,"versaoAnterior" integer,quantidade integer,incompativel boolean,desatualizada boolean)
LANGUAGE sql VOLATILE AS $$
 WITH p AS MATERIALIZED(SELECT *,"direitoCentavos"::bigint-"alocadoLiquidacoesCentavos" saldo FROM posicoes_liquidacao_repasse_fontes(cid,prof)),
 anterior AS(SELECT l.id,l.versao FROM "LiquidacaoRepasse" l WHERE l."clinicaId"=cid AND l."profissionalId"=prof ORDER BY l.versao DESC LIMIT 1),
 totais AS(SELECT
 COALESCE(jsonb_agg(jsonb_build_object('clinicaId',p."clinicaId",'profissionalId',p."profissionalId",'cobrancaId',p."cobrancaId",'apuracaoId',p."apuracaoId",'versaoApuracao',p."versaoApuracao",'assinaturaApuracao',p."assinaturaApuracao",'assinaturaAtual',p."assinaturaAtual",'comissaoTotalCentavos',p."comissaoTotalCentavos",'direitoCentavos',p."direitoCentavos",'alocadoLiquidacoesCentavos',p."alocadoLiquidacoesCentavos")
 || CASE WHEN p.origem='pacote' THEN jsonb_build_object('origem','pacote') ELSE '{}'::jsonb END ORDER BY p."cobrancaId",p.origem),'[]'::jsonb) posicoes,
 COALESCE(jsonb_agg(jsonb_build_object('cobrancaId',p."cobrancaId",'apuracaoId',p."apuracaoId",'versaoApuracao',p."versaoApuracao",'direitoCentavos',p."direitoCentavos",'alocadoLiquidacoesCentavos',p."alocadoLiquidacoesCentavos",'saldoCentavos',p.saldo)
 || CASE WHEN p.origem='pacote' THEN jsonb_build_object('origem','pacote') ELSE '{}'::jsonb END ORDER BY p."cobrancaId",p.origem) FILTER(WHERE p.saldo<>0),'[]'::jsonb) itens,
 COALESCE(sum(p.saldo) FILTER(WHERE p.saldo>0),0)::bigint creditos,
 COALESCE(-sum(p.saldo) FILTER(WHERE p.saldo<0),0)::bigint ajustes,
 count(*)::integer quantidade,
 (COALESCE(bool_or(p."assinaturaAtual" IS NULL OR p."direitoCentavos"<0 OR p."direitoCentavos">p."comissaoTotalCentavos" OR p."alocadoLiquidacoesCentavos"<0 OR p."alocadoLiquidacoesCentavos">p."comissaoTotalCentavos"),false)
 OR count(*)<>count(DISTINCT p."cobrancaId") OR count(*)<>count(DISTINCT p."apuracaoId")) incompativel,
 COALESCE(bool_or(p."assinaturaAtual" IS NOT NULL AND p."assinaturaAtual"<>p."assinaturaApuracao"),false) desatualizada FROM p)
 SELECT t.posicoes,t.itens,t.creditos,t.ajustes,t.creditos-t.ajustes,
 encode(sha256(convert_to(jsonb_build_array(cid,prof,(SELECT id FROM anterior),t.posicoes)::text,'UTF8')),'hex'),
 (SELECT id FROM anterior),COALESCE((SELECT versao FROM anterior),0),t.quantidade,t.incompativel,t.desatualizada FROM totais t;
$$;
