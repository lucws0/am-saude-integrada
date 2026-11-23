CREATE TABLE "PoliticaRateioRepasse" (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), "clinicaId" uuid NOT NULL REFERENCES "Clinica"(id),
 modalidade varchar(16) NOT NULL CHECK(modalidade IN('pacote','mensalidade')),
 versao integer NOT NULL CHECK(versao>=1),"anteriorId" uuid UNIQUE REFERENCES "PoliticaRateioRepasse"(id),
 regras jsonb NOT NULL,"referenciaValidacao" varchar(160) NOT NULL CHECK(length("referenciaValidacao")>0 AND "referenciaValidacao" !~ '^[[:space:]]|[[:space:]]$'),
 "confirmarAprovacao" boolean NOT NULL CHECK("confirmarAprovacao"),
 "conteudoHash" char(64) NOT NULL CHECK("conteudoHash" ~ '^[a-f0-9]{64}$'),
 "autorId" uuid NOT NULL,"chavePedido" uuid NOT NULL,"pedidoHash" char(64) NOT NULL CHECK("pedidoHash" ~ '^[a-f0-9]{64}$'),
 "criadoEm" timestamptz(3) NOT NULL DEFAULT clock_timestamp(),
 UNIQUE("clinicaId",modalidade,versao),UNIQUE("clinicaId",modalidade,"conteudoHash"),
 UNIQUE("clinicaId","autorId","chavePedido")
);
CREATE FUNCTION assinatura_politica_rateio_repasse(mod varchar, r jsonb, ref text) RETURNS text
LANGUAGE sql IMMUTABLE STRICT AS $$
 SELECT encode(sha256(convert_to(jsonb_build_array(mod,r,ref)::text,'UTF8')),'hex');
$$;
CREATE FUNCTION proteger_politica_rateio_repasse() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE anterior record; esperadas jsonb;
BEGIN
 IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'Politica de rateio imutavel'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('recebiveis:'||NEW."clinicaId"::text,0));
 IF NOT EXISTS(SELECT 1 FROM "Usuario" u JOIN "Clinica" c ON c.id=u."clinicaId" AND c.ativa
 JOIN "UsuarioPerfil" up ON up."usuarioId"=u.id JOIN "Perfil" p ON p.id=up."perfilId" AND p.codigo='admin'
 WHERE u.id=NEW."autorId" AND u."clinicaId"=NEW."clinicaId" AND u.ativo AND u."desativadoEm" IS NULL)
 THEN RAISE EXCEPTION 'Aprovacao exige admin atual da clinica'; END IF;
 esperadas=jsonb_build_object('metodoRateio','maiores_medias_v1','unidadesSemUso','reservar_sem_repasse',
 'faltas','conferencia_explicita','cancelamentos','conferencia_explicita','atribuicaoProfissional','por_unidade_identificada','comissao','alocacao_explicita');
 IF NEW.modalidade='pacote' THEN esperadas=esperadas||jsonb_build_object('liberacaoCreditos','quitacao_integral','limiteUnidades',500);
 ELSE esperadas=esperadas||jsonb_build_object('limiteUnidades',1000); END IF;
 IF NEW.regras<>esperadas OR NEW."referenciaValidacao"<>btrim(NEW."referenciaValidacao")
 OR NEW."conteudoHash"<>assinatura_politica_rateio_repasse(NEW.modalidade,NEW.regras,NEW."referenciaValidacao")
 THEN RAISE EXCEPTION 'Regras ou assinatura de politica invalidas'; END IF;
 SELECT * INTO anterior FROM "PoliticaRateioRepasse" WHERE "clinicaId"=NEW."clinicaId" AND modalidade=NEW.modalidade ORDER BY versao DESC LIMIT 1;
 IF NEW."anteriorId" IS DISTINCT FROM anterior.id OR NEW.versao<>COALESCE(anterior.versao,0)+1
 THEN RAISE EXCEPTION 'Revisao anterior de politica divergente'; END IF;
 IF anterior."conteudoHash"=NEW."conteudoHash" THEN RAISE EXCEPTION 'Politica sem alteracao'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER "PoliticaRateioRepasse_proteger" BEFORE INSERT OR UPDATE OR DELETE ON "PoliticaRateioRepasse"
FOR EACH ROW EXECUTE FUNCTION proteger_politica_rateio_repasse();
ALTER TABLE "EventoFinanceiro" DROP CONSTRAINT "EventoFinanceiro_recurso_check";
ALTER TABLE "EventoFinanceiro" ADD CONSTRAINT "EventoFinanceiro_recurso_check" CHECK (
  recurso IN ('regra_preco','snapshot_preco','cobranca','pagamento','estorno_pagamento','pacote',
  'mensalidade','competencia_mensalidade','origem_sessao','ajuste_origem_mensal','compensacao_mensal',
  'ajuste_origem_avulsa','compensacao_avulsa','aprovar_cancel_avulsa','cancelamento_avulsa',
  'aprov_cancel_recebida','cancel_avulsa_recebida','processamento_sessao','politica_faturamento',
  'despesa','liquidacao_despesa','caixa_diario','fechamento_caixa','ajuste_fechamento','apuracao_repasse','liquidacao_repasse','politica_rateio_repasse')
);

CREATE FUNCTION auditar_politica_rateio_repasse() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM "EventoFinanceiro" e WHERE e.recurso='politica_rateio_repasse' AND e.acao='criar'
 AND e."registroId"=NEW.id AND e."clinicaId"=NEW."clinicaId" AND e."atorId"=NEW."autorId"
 AND e."correlacaoId"=NEW."chavePedido" AND e.xmin::text=(txid_current()%4294967296)::text)
 THEN RAISE EXCEPTION 'Politica de rateio exige auditoria nova'; END IF;
 RETURN NEW;
END $$;
CREATE CONSTRAINT TRIGGER "PoliticaRateioRepasse_auditoria" AFTER INSERT ON "PoliticaRateioRepasse"
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION auditar_politica_rateio_repasse();
