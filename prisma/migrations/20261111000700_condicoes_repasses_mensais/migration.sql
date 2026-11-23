-- Declaração administrativa de condições da competência; não gera repasse.
CREATE FUNCTION fonte_condicoes_repasse_mensal(cid uuid, cob uuid) RETURNS jsonb LANGUAGE sql VOLATILE AS $$
 SELECT jsonb_build_object('politicaId',p.id,'versaoPolitica',p.versao,'origem',jsonb_build_object(
 'modalidade','mensalidade','clinicaId',cid,'contratoId',ct.id,'competenciaId',m.id,'competencia',m.competencia,
 'cobrancaId',c.id,'itemCobrancaId',i.id,'profissionalContratadoId',ct."profissionalId",'servicoId',ct."servicoId",'valorMensalCentavos',m."valorCentavos"))
 FROM "Cobranca" c JOIN "ItemCobranca" i ON i."cobrancaId"=c.id
 JOIN "CompetenciaMensalidade" m ON m.id=i."competenciaMensalidadeId" AND m."clinicaId"=c."clinicaId"
 JOIN "ContratoMensalidade" ct ON ct.id=m."contratoId" AND ct."clinicaId"=c."clinicaId"
 JOIN "Profissional" pr ON pr.id=ct."profissionalId" AND pr."clinicaId"=c."clinicaId"
 JOIN "Servico" s ON s.id=ct."servicoId" AND s."clinicaId"=c."clinicaId" AND s.especialidade='psicologia'
 CROSS JOIN LATERAL(SELECT id,versao FROM "PoliticaRateioRepasse" WHERE "clinicaId"=cid AND modalidade='mensalidade' ORDER BY versao DESC LIMIT 1) p
 WHERE c.id=cob AND c."clinicaId"=cid AND ct."pacienteId"=c."pacienteId"
 AND m."valorCentavos"=ct."valorMensalCentavos" AND m."valorCentavos">0
 AND (SELECT count(*) FROM "ItemCobranca" x WHERE x."cobrancaId"=c.id)=1
 AND i.quantidade=1 AND i."snapshotPrecoId" IS NULL AND i."valorCentavos"=m."valorCentavos"
 AND c."brutoCentavos"=m."valorCentavos" AND c."descontoCentavos"=0 AND c."liquidoCentavos"=c."brutoCentavos"
 AND NOT EXISTS(SELECT 1 FROM "Pacote" x WHERE x."itemCobrancaId"=i.id)
 AND NOT EXISTS(SELECT 1 FROM "CancelamentoCobranca" x WHERE x."cobrancaId"=c.id);
$$;
CREATE FUNCTION assinatura_fonte_condicoes_mensais(s jsonb) RETURNS text LANGUAGE sql IMMUTABLE STRICT AS $$
 SELECT encode(sha256(convert_to(s::text,'UTF8')),'hex');
$$;
CREATE FUNCTION montar_condicoes_repasse_mensal(cid uuid,cob uuid,n integer,r jsonb,v integer,ref_fonte text,ref_validacao text)
RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE fonte jsonb; base bigint; comissao bigint; valor bigint;
BEGIN
 fonte=fonte_condicoes_repasse_mensal(cid,cob);
 IF fonte IS NULL OR n IS NULL OR n NOT BETWEEN 1 AND 1000 OR v IS NULL OR v<1
 OR r IS NULL OR jsonb_typeof(r)<>'object'
 OR ref_fonte IS NULL OR length(ref_fonte) NOT BETWEEN 1 AND 160 OR ref_fonte ~ '^[[:space:]]|[[:space:]]$'
 OR ref_validacao IS NULL OR length(ref_validacao) NOT BETWEEN 1 AND 160 OR ref_validacao ~ '^[[:space:]]|[[:space:]]$'
 THEN RAISE EXCEPTION 'Fonte ou declaracao mensal incompativel'; END IF;
 base=(fonte->'origem'->>'valorMensalCentavos')::bigint;
 IF r->>'tipo'='fixo' AND r-ARRAY['tipo','valorCentavos']::text[]='{}'::jsonb
 AND jsonb_typeof(r->'valorCentavos')='number' AND r->>'valorCentavos' ~ '^[0-9]+$'
 THEN comissao=(r->>'valorCentavos')::bigint;
 ELSIF r->>'tipo'='percentual' AND r-ARRAY['tipo','pontosBase']::text[]='{}'::jsonb
 AND jsonb_typeof(r->'pontosBase')='number' AND r->>'pontosBase' ~ '^[0-9]+$'
 THEN
  valor=(r->>'pontosBase')::bigint;
  IF valor NOT BETWEEN 0 AND 10000 THEN RAISE EXCEPTION 'Percentual mensal invalido'; END IF;
  comissao=(base*valor+5000)/10000;
 ELSE RAISE EXCEPTION 'Regra mensal invalida'; END IF;
 IF comissao NOT BETWEEN 0 AND base THEN RAISE EXCEPTION 'Comissao mensal excede a base'; END IF;
 RETURN jsonb_build_object('formato',1,'origem',fonte->'origem','versao',v,'referenciaValidacao',ref_validacao,
 'confirmarDeclaracaoAdministrativa',true,'quantidade',n,'orcamento',jsonb_build_object(
 'fonte','declaracao_administrativa_mensal','referenciaFonte',ref_fonte,'criterio','regra_sobre_base_mensal_total',
 'baseTotalCentavos',base,'regra',r,'comissaoTotalCentavos',comissao));
END $$;
CREATE FUNCTION assinatura_condicoes_repasse_mensal(pid uuid,s jsonb) RETURNS text LANGUAGE sql IMMUTABLE STRICT AS $$
 SELECT encode(sha256(convert_to(jsonb_build_array(pid,s)::text,'UTF8')),'hex');
$$;
CREATE TABLE "CondicoesRepasseMensalidade" (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),"clinicaId" uuid NOT NULL REFERENCES "Clinica"(id),
 "cobrancaId" uuid NOT NULL REFERENCES "Cobranca"(id),"competenciaId" uuid NOT NULL REFERENCES "CompetenciaMensalidade"(id),
 "politicaId" uuid NOT NULL REFERENCES "PoliticaRateioRepasse"(id),versao integer NOT NULL CHECK(versao>=1),
 "anteriorId" uuid UNIQUE REFERENCES "CondicoesRepasseMensalidade"(id),quantidade integer NOT NULL CHECK(quantidade BETWEEN 1 AND 1000),
 regra jsonb NOT NULL,"referenciaFonte" varchar(160) NOT NULL,"referenciaValidacao" varchar(160) NOT NULL,
 "confirmarDeclaracaoAdministrativa" boolean NOT NULL CHECK("confirmarDeclaracaoAdministrativa"),
 "fonteConferida" char(64) NOT NULL CHECK("fonteConferida" ~ '^[a-f0-9]{64}$'),snapshot jsonb NOT NULL,
 assinatura char(64) NOT NULL CHECK(assinatura ~ '^[a-f0-9]{64}$'),"autorId" uuid NOT NULL,"chavePedido" uuid NOT NULL,
 "pedidoHash" char(64) NOT NULL CHECK("pedidoHash" ~ '^[a-f0-9]{64}$'),"criadoEm" timestamptz(3) NOT NULL DEFAULT clock_timestamp(),
 UNIQUE("competenciaId",versao),UNIQUE("clinicaId","autorId","chavePedido")
);
CREATE INDEX "CondicoesRepasseMensalidade_clinicaId_cobrancaId_versao_idx" ON "CondicoesRepasseMensalidade"("clinicaId","cobrancaId",versao);
CREATE FUNCTION proteger_condicoes_repasse_mensal() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE fonte jsonb; esperado jsonb; anterior "CondicoesRepasseMensalidade"%ROWTYPE;
BEGIN
 IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'Condicoes mensais imutaveis'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('recebiveis:'||NEW."clinicaId"::text,0));
 IF NOT EXISTS(SELECT 1 FROM "Usuario" u JOIN "Clinica" c ON c.id=u."clinicaId" AND c.ativa
 JOIN "UsuarioPerfil" up ON up."usuarioId"=u.id JOIN "Perfil" p ON p.id=up."perfilId" AND p.codigo='admin'
 WHERE u.id=NEW."autorId" AND u."clinicaId"=NEW."clinicaId" AND u.ativo AND u."desativadoEm" IS NULL)
 THEN RAISE EXCEPTION 'Declaracao mensal exige admin atual'; END IF;
 fonte=fonte_condicoes_repasse_mensal(NEW."clinicaId",NEW."cobrancaId");
 IF fonte IS NULL OR NEW."competenciaId" IS DISTINCT FROM (fonte->'origem'->>'competenciaId')::uuid
 OR NEW."politicaId" IS DISTINCT FROM (fonte->>'politicaId')::uuid
 OR NEW."fonteConferida" IS DISTINCT FROM assinatura_fonte_condicoes_mensais(fonte)
 THEN RAISE EXCEPTION 'Fonte mensal alterada ou incompativel'; END IF;
 SELECT * INTO anterior FROM "CondicoesRepasseMensalidade" WHERE "competenciaId"=NEW."competenciaId" ORDER BY versao DESC LIMIT 1;
 IF anterior.versao=2147483647 THEN RAISE EXCEPTION 'Limite de versao mensal'; END IF;
 IF NEW."anteriorId" IS DISTINCT FROM anterior.id OR NEW.versao<>COALESCE(anterior.versao,0)+1
 THEN RAISE EXCEPTION 'Revisao mensal anterior divergente'; END IF;
 esperado=montar_condicoes_repasse_mensal(NEW."clinicaId",NEW."cobrancaId",NEW.quantidade,NEW.regra,NEW.versao,NEW."referenciaFonte",NEW."referenciaValidacao");
 IF NEW.snapshot IS DISTINCT FROM esperado OR NEW.assinatura IS DISTINCT FROM assinatura_condicoes_repasse_mensal(NEW."politicaId",esperado)
 THEN RAISE EXCEPTION 'Snapshot ou assinatura mensal divergente'; END IF;
 IF (NEW.quantidade,NEW.regra,NEW."referenciaFonte",NEW."referenciaValidacao",NEW."politicaId")
 IS NOT DISTINCT FROM (anterior.quantidade,anterior.regra,anterior."referenciaFonte",anterior."referenciaValidacao",anterior."politicaId")
 THEN RAISE EXCEPTION 'Declaracao mensal sem alteracao'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER "CondicoesRepasseMensalidade_proteger" BEFORE INSERT OR UPDATE OR DELETE ON "CondicoesRepasseMensalidade"
FOR EACH ROW EXECUTE FUNCTION proteger_condicoes_repasse_mensal();

ALTER TABLE "EventoFinanceiro" DROP CONSTRAINT "EventoFinanceiro_recurso_check";
ALTER TABLE "EventoFinanceiro" ADD CONSTRAINT "EventoFinanceiro_recurso_check" CHECK (
 recurso IN ('regra_preco','snapshot_preco','cobranca','pagamento','estorno_pagamento','pacote',
 'mensalidade','competencia_mensalidade','origem_sessao','ajuste_origem_mensal','compensacao_mensal',
 'ajuste_origem_avulsa','compensacao_avulsa','aprovar_cancel_avulsa','cancelamento_avulsa',
 'aprov_cancel_recebida','cancel_avulsa_recebida','processamento_sessao','politica_faturamento',
 'despesa','liquidacao_despesa','caixa_diario','fechamento_caixa','ajuste_fechamento','apuracao_repasse','liquidacao_repasse','politica_rateio_repasse','composicao_rateio_pacote','apuracao_rateio_pacote','condicoes_repasse_mensal')
);

CREATE FUNCTION auditar_condicoes_repasse_mensal() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM "EventoFinanceiro" e WHERE e.recurso='condicoes_repasse_mensal' AND e.acao='criar'
 AND e."registroId"=NEW.id AND e."clinicaId"=NEW."clinicaId" AND e."atorId"=NEW."autorId"
 AND e."correlacaoId"=NEW."chavePedido" AND e.xmin::text=(txid_current()%4294967296)::text)
 THEN RAISE EXCEPTION 'Declaracao mensal exige auditoria nova'; END IF;
 RETURN NEW;
END $$;
CREATE CONSTRAINT TRIGGER "CondicoesRepasseMensalidade_auditoria" AFTER INSERT ON "CondicoesRepasseMensalidade"
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION auditar_condicoes_repasse_mensal();
