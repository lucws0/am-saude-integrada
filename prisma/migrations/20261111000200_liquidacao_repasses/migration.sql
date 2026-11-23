ALTER TABLE "Despesa" ALTER COLUMN "favorecidoNome" TYPE varchar(150);

CREATE TABLE "LiquidacaoRepasse" (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),"clinicaId" uuid NOT NULL REFERENCES "Clinica"(id),
 "profissionalId" uuid NOT NULL,versao integer NOT NULL CHECK(versao>=1),
 "anteriorId" uuid UNIQUE REFERENCES "LiquidacaoRepasse"(id) ON DELETE RESTRICT,
 "assinaturaConferida" char(64) NOT NULL CHECK("assinaturaConferida" ~ '^[a-f0-9]{64}$'),
 itens jsonb NOT NULL CHECK(jsonb_typeof(itens)='array' AND jsonb_array_length(itens) BETWEEN 1 AND 1000),
 "creditosCentavos" bigint NOT NULL CHECK("creditosCentavos">=0),
 "ajustesNegativosCentavos" bigint NOT NULL CHECK("ajustesNegativosCentavos">=0),
 "valorCentavos" integer NOT NULL CHECK("valorCentavos" BETWEEN 0 AND 999999999),
 "referenciaConferencia" varchar(160) NOT NULL CHECK(length(btrim("referenciaConferencia"))>0),
 "conferenciaConfirmada" boolean NOT NULL CHECK("conferenciaConfirmada"),
 "compensacaoConfirmada" boolean NOT NULL,"motivoCompensacao" varchar(500),
 "despesaId" uuid UNIQUE,"liquidacaoDespesaId" uuid UNIQUE REFERENCES "LiquidacaoDespesa"(id),
 metodo varchar(16),"liquidadoEm" timestamptz(3),"autorId" uuid NOT NULL,"chavePedido" uuid NOT NULL,
 "pedidoHash" char(64) NOT NULL CHECK("pedidoHash" ~ '^[a-f0-9]{64}$'),
 "criadoEm" timestamptz(3) NOT NULL DEFAULT clock_timestamp(),
 FOREIGN KEY("despesaId","clinicaId") REFERENCES "Despesa"(id,"clinicaId") ON DELETE RESTRICT,
 UNIQUE("clinicaId","profissionalId",versao),UNIQUE("clinicaId","profissionalId","assinaturaConferida"),
 UNIQUE("clinicaId","autorId","chavePedido")
);

-- Verifica fontes mesmo nas posições zeradas antes de retirá-las da composição.
CREATE FUNCTION posicoes_liquidacao_repasse(cid uuid, prof uuid)
RETURNS TABLE("clinicaId" uuid,"profissionalId" uuid,"cobrancaId" uuid,"apuracaoId" uuid,"versaoApuracao" integer,
 "assinaturaApuracao" text,"assinaturaAtual" text,"comissaoTotalCentavos" integer,"direitoCentavos" integer,
 "alocadoLiquidacoesCentavos" bigint)
LANGUAGE sql STABLE AS $$
 WITH ultimas AS (
 SELECT DISTINCT ON(a."cobrancaId") a.* FROM "ApuracaoRepasse" a
 WHERE a."clinicaId"=cid AND a."profissionalId"=prof ORDER BY a."cobrancaId",a.versao DESC
 ), alocados AS (
 SELECT x."cobrancaId",SUM(x."saldoCentavos")::bigint total FROM "LiquidacaoRepasse" l
 CROSS JOIN LATERAL jsonb_to_recordset(l.itens) x("cobrancaId" uuid,"saldoCentavos" integer)
 WHERE l."clinicaId"=cid AND l."profissionalId"=prof GROUP BY x."cobrancaId"
 )
 SELECT cid,prof,a."cobrancaId",a.id,a.versao,a."assinaturaConferida"::text,b."assinaturaConferida",
 a."comissaoTotalCentavos",a."direitoCentavos",COALESCE(x.total,0)::bigint
 FROM ultimas a LEFT JOIN alocados x ON x."cobrancaId"=a."cobrancaId"
 LEFT JOIN LATERAL base_apuracao_repasse(cid,a."cobrancaId") b ON true
 WHERE a."direitoCentavos"<>COALESCE(x.total,0) OR a."assinaturaConferida" IS DISTINCT FROM b."assinaturaConferida"
 ORDER BY a."cobrancaId" LIMIT 1001;
$$;

CREATE FUNCTION saldo_liquidacao_repasse(cid uuid, prof uuid)
RETURNS TABLE(posicoes jsonb,itens jsonb,creditos bigint,ajustes bigint,liquido bigint,
 assinatura text,"anteriorId" uuid,"versaoAnterior" integer,quantidade integer,incompativel boolean,desatualizada boolean)
LANGUAGE sql STABLE AS $$
 WITH p AS MATERIALIZED(SELECT *,"direitoCentavos"::bigint-"alocadoLiquidacoesCentavos" saldo FROM posicoes_liquidacao_repasse(cid,prof)),
 anterior AS(SELECT l.id,l.versao FROM "LiquidacaoRepasse" l WHERE l."clinicaId"=cid AND l."profissionalId"=prof ORDER BY l.versao DESC LIMIT 1),
 totais AS(SELECT
 COALESCE(jsonb_agg(jsonb_build_object('clinicaId',p."clinicaId",'profissionalId',p."profissionalId",'cobrancaId',p."cobrancaId",'apuracaoId',p."apuracaoId",'versaoApuracao',p."versaoApuracao",'assinaturaApuracao',p."assinaturaApuracao",'assinaturaAtual',p."assinaturaAtual",'comissaoTotalCentavos',p."comissaoTotalCentavos",'direitoCentavos',p."direitoCentavos",'alocadoLiquidacoesCentavos',p."alocadoLiquidacoesCentavos") ORDER BY p."cobrancaId"),'[]'::jsonb) posicoes,
 COALESCE(jsonb_agg(jsonb_build_object('cobrancaId',p."cobrancaId",'apuracaoId',p."apuracaoId",'versaoApuracao',p."versaoApuracao",'direitoCentavos',p."direitoCentavos",'alocadoLiquidacoesCentavos',p."alocadoLiquidacoesCentavos",'saldoCentavos',p.saldo) ORDER BY p."cobrancaId") FILTER(WHERE p.saldo<>0),'[]'::jsonb) itens,
 COALESCE(sum(p.saldo) FILTER(WHERE p.saldo>0),0)::bigint creditos,
 COALESCE(-sum(p.saldo) FILTER(WHERE p.saldo<0),0)::bigint ajustes,
 count(*)::integer quantidade,COALESCE(bool_or(p."assinaturaAtual" IS NULL),false) incompativel,
 COALESCE(bool_or(p."assinaturaAtual" IS NOT NULL AND p."assinaturaAtual"<>p."assinaturaApuracao"),false) desatualizada FROM p)
 SELECT t.posicoes,t.itens,t.creditos,t.ajustes,t.creditos-t.ajustes,
 encode(sha256(convert_to(jsonb_build_array(cid,prof,(SELECT id FROM anterior),t.posicoes)::text,'UTF8')),'hex'),
 (SELECT id FROM anterior),COALESCE((SELECT versao FROM anterior),0),t.quantidade,t.incompativel,t.desatualizada FROM totais t;
$$;

CREATE FUNCTION proteger_liquidacao_repasse() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE s record; d record;
BEGIN
 IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'Liquidacao de repasse imutavel'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('recebiveis:'||NEW."clinicaId"::text,0));
 IF NOT EXISTS(SELECT 1 FROM "Usuario" u JOIN "Clinica" c ON c.id=u."clinicaId" AND c.ativa
 JOIN "UsuarioPerfil" up ON up."usuarioId"=u.id JOIN "Perfil" p ON p.id=up."perfilId" AND p.codigo IN('admin','financeiro')
 WHERE u.id=NEW."autorId" AND u."clinicaId"=NEW."clinicaId" AND u.ativo AND u."desativadoEm" IS NULL)
 OR NOT EXISTS(SELECT 1 FROM "Profissional" p WHERE p.id=NEW."profissionalId" AND p."clinicaId"=NEW."clinicaId")
 THEN RAISE EXCEPTION 'Contexto ou autor de liquidacao invalido'; END IF;
 SELECT * INTO s FROM saldo_liquidacao_repasse(NEW."clinicaId",NEW."profissionalId");
 IF s.quantidade>1000 OR s.incompativel OR s.desatualizada OR jsonb_array_length(s.itens)=0
 OR s.liquido<0 OR s.liquido>999999999 THEN RAISE EXCEPTION 'Saldo de liquidacao exige conferencia'; END IF;
 IF NEW."anteriorId" IS DISTINCT FROM s."anteriorId" OR NEW.versao<>s."versaoAnterior"+1
 OR NEW."assinaturaConferida"<>s.assinatura OR NEW.itens<>s.itens OR NEW."creditosCentavos"<>s.creditos
 OR NEW."ajustesNegativosCentavos"<>s.ajustes OR NEW."valorCentavos"<>s.liquido
 THEN RAISE EXCEPTION 'Composicao ou revisao de liquidacao divergente'; END IF;
 IF (s.ajustes>0 AND (NOT NEW."compensacaoConfirmada" OR COALESCE(length(btrim(NEW."motivoCompensacao")),0)=0))
 OR (s.ajustes=0 AND (NEW."compensacaoConfirmada" OR NEW."motivoCompensacao" IS NOT NULL))
 THEN RAISE EXCEPTION 'Compensacao exige decisao explicita'; END IF;
 IF s.liquido=0 THEN
   IF NEW."despesaId" IS NOT NULL OR NEW."liquidacaoDespesaId" IS NOT NULL OR NEW.metodo IS NOT NULL OR NEW."liquidadoEm" IS NOT NULL
   THEN RAISE EXCEPTION 'Compensacao sem desembolso nao cria despesa'; END IF;
 ELSE
   SELECT de."valorCentavos",de."autorId",de."chavePedido",de.xmin::text dx,
   ld."autorId" la,ld."chavePedido" lc,ld.metodo,ld."liquidadoEm",ld.xmin::text lx
   INTO d FROM "Despesa" de JOIN "LiquidacaoDespesa" ld ON ld."despesaId"=de.id AND ld."clinicaId"=de."clinicaId"
   WHERE de.id=NEW."despesaId" AND ld.id=NEW."liquidacaoDespesaId" AND de."clinicaId"=NEW."clinicaId";
   IF NOT FOUND THEN RAISE EXCEPTION 'Liquidacao exige saida financeira vinculada'; END IF;
   IF d."valorCentavos"<>NEW."valorCentavos" OR d."autorId"<>NEW."autorId" OR d.la<>NEW."autorId"
   OR d."chavePedido"<>NEW."chavePedido" OR d.lc<>NEW."chavePedido"
   OR d.metodo IS DISTINCT FROM NEW.metodo OR d."liquidadoEm" IS DISTINCT FROM NEW."liquidadoEm"
   OR d.dx<>(txid_current()%4294967296)::text OR d.lx<>(txid_current()%4294967296)::text
   THEN RAISE EXCEPTION 'Saida financeira deve ser nova e corresponder ao repasse'; END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER "LiquidacaoRepasse_proteger" BEFORE INSERT OR UPDATE OR DELETE ON "LiquidacaoRepasse"
FOR EACH ROW EXECUTE FUNCTION proteger_liquidacao_repasse();

ALTER TABLE "EventoFinanceiro" DROP CONSTRAINT "EventoFinanceiro_recurso_check";
ALTER TABLE "EventoFinanceiro" ADD CONSTRAINT "EventoFinanceiro_recurso_check" CHECK (
  recurso IN ('regra_preco','snapshot_preco','cobranca','pagamento','estorno_pagamento','pacote',
  'mensalidade','competencia_mensalidade','origem_sessao','ajuste_origem_mensal','compensacao_mensal',
  'ajuste_origem_avulsa','compensacao_avulsa','aprovar_cancel_avulsa','cancelamento_avulsa',
  'aprov_cancel_recebida','cancel_avulsa_recebida','processamento_sessao','politica_faturamento',
  'despesa','liquidacao_despesa','caixa_diario','fechamento_caixa','ajuste_fechamento','apuracao_repasse','liquidacao_repasse')
);
CREATE FUNCTION auditar_liquidacao_repasse() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM "EventoFinanceiro" e WHERE e.recurso='liquidacao_repasse' AND e.acao='criar'
 AND e."registroId"=NEW.id AND e."clinicaId"=NEW."clinicaId" AND e."atorId"=NEW."autorId"
 AND e."correlacaoId"=NEW."chavePedido" AND e.xmin::text=(txid_current()%4294967296)::text)
 THEN RAISE EXCEPTION 'Liquidacao de repasse exige auditoria nova'; END IF;
 RETURN NEW;
END $$;
CREATE CONSTRAINT TRIGGER "LiquidacaoRepasse_auditoria" AFTER INSERT ON "LiquidacaoRepasse"
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION auditar_liquidacao_repasse();
