-- Base avulsa conservadora. Retorna zero linhas quando depende de outra política.
CREATE FUNCTION base_apuracao_repasse(cid uuid, cob uuid)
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
 SELECT COALESCE(sum(a."valorCentavos") FILTER(WHERE e.id IS NULL),0)::bigint recebido,
 COALESCE(jsonb_agg(jsonb_build_array(a.id,p.id,a."valorCentavos",e.id) ORDER BY a.id),'[]'::jsonb) fontes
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

CREATE TABLE "ApuracaoRepasse" (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 "clinicaId" uuid NOT NULL REFERENCES "Clinica"(id) ON DELETE RESTRICT,
 "cobrancaId" uuid NOT NULL REFERENCES "Cobranca"(id) ON DELETE RESTRICT,
 "itemCobrancaId" uuid NOT NULL REFERENCES "ItemCobranca"(id) ON DELETE RESTRICT,
 "snapshotPrecoId" uuid NOT NULL REFERENCES "SnapshotPreco"(id) ON DELETE RESTRICT,
 "profissionalId" uuid NOT NULL,"sessaoId" uuid NOT NULL,"eventoOrigemId" uuid NOT NULL,
 "versaoSessao" integer NOT NULL CHECK("versaoSessao">=2),
 versao integer NOT NULL CHECK(versao>=1),
 "anteriorId" uuid UNIQUE REFERENCES "ApuracaoRepasse"(id) ON DELETE RESTRICT,
 "baseElegivelCentavos" integer NOT NULL CHECK("baseElegivelCentavos" BETWEEN 0 AND 999999999),
 "comissaoTotalCentavos" integer NOT NULL CHECK("comissaoTotalCentavos" BETWEEN 0 AND "baseElegivelCentavos"),
 "recebidoCentavos" integer NOT NULL CHECK("recebidoCentavos" BETWEEN 0 AND "baseElegivelCentavos"),
 "direitoCentavos" integer NOT NULL CHECK("direitoCentavos" BETWEEN 0 AND "comissaoTotalCentavos"),
 "movimentoCentavos" integer NOT NULL CHECK("movimentoCentavos" BETWEEN -999999999 AND 999999999),
 "assinaturaConferida" char(64) NOT NULL CHECK("assinaturaConferida" ~ '^[a-f0-9]{64}$'),
 "autorId" uuid NOT NULL,"chavePedido" uuid NOT NULL,
 "pedidoHash" char(64) NOT NULL CHECK("pedidoHash" ~ '^[a-f0-9]{64}$'),
 "criadoEm" timestamptz(3) NOT NULL DEFAULT clock_timestamp(),
 UNIQUE("cobrancaId",versao),UNIQUE("cobrancaId","assinaturaConferida"),
 UNIQUE("clinicaId","autorId","chavePedido")
);
CREATE INDEX "ApuracaoRepasse_clinicaId_profissionalId_criadoEm_id_idx" ON "ApuracaoRepasse"("clinicaId","profissionalId","criadoEm",id);

CREATE FUNCTION proteger_apuracao_repasse() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE base record; anterior "ApuracaoRepasse"%ROWTYPE;
BEGIN
 IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'Apuracao de repasse imutavel'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('recebiveis:'||NEW."clinicaId"::text,0));
 IF NOT EXISTS(SELECT 1 FROM "Usuario" u JOIN "Clinica" c ON c.id=u."clinicaId" AND c.ativa
 JOIN "UsuarioPerfil" up ON up."usuarioId"=u.id JOIN "Perfil" p ON p.id=up."perfilId" AND p.codigo IN ('admin','financeiro')
 WHERE u.id=NEW."autorId" AND u."clinicaId"=NEW."clinicaId" AND u.ativo AND u."desativadoEm" IS NULL)
 THEN RAISE EXCEPTION 'Autor de apuracao sem permissao'; END IF;
 SELECT * INTO base FROM base_apuracao_repasse(NEW."clinicaId",NEW."cobrancaId");
 IF NOT FOUND THEN RAISE EXCEPTION 'Base de repasse incompativel'; END IF;
 IF (NEW."itemCobrancaId",NEW."snapshotPrecoId",NEW."profissionalId",NEW."sessaoId",NEW."eventoOrigemId",NEW."versaoSessao",
     NEW."baseElegivelCentavos",NEW."comissaoTotalCentavos",NEW."recebidoCentavos",NEW."direitoCentavos",NEW."assinaturaConferida")
 IS DISTINCT FROM (base."itemCobrancaId",base."snapshotPrecoId",base."profissionalId",base."sessaoId",base."eventoOrigemId",base."versaoSessao",
     base."baseElegivelCentavos",base."comissaoTotalCentavos",base."recebidoCentavos",base."direitoCentavos",base."assinaturaConferida")
 THEN RAISE EXCEPTION 'Valores ou movimentos de repasse divergentes'; END IF;
 SELECT * INTO anterior FROM "ApuracaoRepasse" WHERE "cobrancaId"=NEW."cobrancaId" ORDER BY versao DESC LIMIT 1;
 IF NEW.versao<>COALESCE(anterior.versao,0)+1 OR NEW."anteriorId" IS DISTINCT FROM anterior.id
 OR NEW."movimentoCentavos"<>NEW."direitoCentavos"-COALESCE(anterior."direitoCentavos",0)
 OR (anterior.id IS NOT NULL AND (NEW."itemCobrancaId",NEW."snapshotPrecoId",NEW."profissionalId",NEW."baseElegivelCentavos",NEW."comissaoTotalCentavos")
 IS DISTINCT FROM (anterior."itemCobrancaId",anterior."snapshotPrecoId",anterior."profissionalId",anterior."baseElegivelCentavos",anterior."comissaoTotalCentavos"))
 THEN RAISE EXCEPTION 'Sequencia ou delta de repasse divergente'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER "ApuracaoRepasse_proteger" BEFORE INSERT OR UPDATE OR DELETE ON "ApuracaoRepasse"
FOR EACH ROW EXECUTE FUNCTION proteger_apuracao_repasse();

ALTER TABLE "EventoFinanceiro" DROP CONSTRAINT "EventoFinanceiro_recurso_check";
ALTER TABLE "EventoFinanceiro" ADD CONSTRAINT "EventoFinanceiro_recurso_check" CHECK (
  recurso IN ('regra_preco','snapshot_preco','cobranca','pagamento','estorno_pagamento','pacote',
  'mensalidade','competencia_mensalidade','origem_sessao','ajuste_origem_mensal','compensacao_mensal',
  'ajuste_origem_avulsa','compensacao_avulsa','aprovar_cancel_avulsa','cancelamento_avulsa',
  'aprov_cancel_recebida','cancel_avulsa_recebida','processamento_sessao','politica_faturamento',
  'despesa','liquidacao_despesa','caixa_diario','fechamento_caixa','ajuste_fechamento','apuracao_repasse')
);
CREATE FUNCTION auditar_apuracao_repasse() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM "EventoFinanceiro" e WHERE e.recurso='apuracao_repasse' AND e.acao='criar'
 AND e."registroId"=NEW.id AND e."clinicaId"=NEW."clinicaId" AND e."atorId"=NEW."autorId"
 AND e."correlacaoId"=NEW."chavePedido" AND e.xmin::text=(txid_current()%4294967296)::text)
 THEN RAISE EXCEPTION 'Apuracao exige auditoria nova na transacao'; END IF;
 RETURN NEW;
END $$;
CREATE CONSTRAINT TRIGGER "ApuracaoRepasse_auditoria" AFTER INSERT ON "ApuracaoRepasse"
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION auditar_apuracao_repasse();
