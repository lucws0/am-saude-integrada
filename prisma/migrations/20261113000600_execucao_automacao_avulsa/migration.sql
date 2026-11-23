-- Integração Confucius após slot Nash20/20 liberado; depende de003, não de005.
-- PASSO4 / Ramanujan. Proposta para Confucius: integrar após 003.
CREATE TABLE "ExecucaoAutomacaoAvulsa" (
 id uuid PRIMARY KEY,
 "clinicaId" uuid NOT NULL REFERENCES "Clinica"(id),
 "configuracaoId" uuid NOT NULL,
 "ativacaoId" uuid NOT NULL UNIQUE REFERENCES "AtivacaoAutomacaoAvulsa"(id),
 "eventoId" uuid NOT NULL UNIQUE REFERENCES "OutboxSessao"(id),
 "sessaoId" uuid NOT NULL UNIQUE REFERENCES "Sessao"(id),
 "cobrancaId" uuid NOT NULL UNIQUE REFERENCES "Cobranca"(id),
 "itemCobrancaId" uuid NOT NULL UNIQUE REFERENCES "ItemCobranca"(id),
 "atorId" uuid NOT NULL REFERENCES "Usuario"(id),
 "chavePedido" uuid NOT NULL,
 "fonteConferida" char(64) NOT NULL CHECK("fonteConferida" ~ '^[a-f0-9]{64}$'),
 "emissaoTx" bigint NOT NULL DEFAULT txid_current(),
 "criadoEm" timestamptz(3) NOT NULL DEFAULT clock_timestamp(),
 FOREIGN KEY("clinicaId","configuracaoId") REFERENCES "ConfiguracaoAutomacaoAvulsa"("clinicaId",id),
 UNIQUE("clinicaId","chavePedido")
);
CREATE TABLE "EventoExecucaoAutomacaoAvulsa" (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 "clinicaId" uuid NOT NULL REFERENCES "Clinica"(id),
 "atorId" uuid NOT NULL REFERENCES "Usuario"(id),
 "execucaoId" uuid NOT NULL UNIQUE REFERENCES "ExecucaoAutomacaoAvulsa"(id),
 "correlacaoId" uuid NOT NULL,
 "emissaoTx" bigint NOT NULL DEFAULT txid_current(),
 "ocorridoEm" timestamptz(3) NOT NULL DEFAULT clock_timestamp()
);
CREATE FUNCTION validar_execucao_automacao_avulsa(p "ExecucaoAutomacaoAvulsa") RETURNS void LANGUAGE plpgsql AS $$
DECLARE cfg "ConfiguracaoAutomacaoAvulsa"; a "AtivacaoAutomacaoAvulsa"; o "OrigemFaturamentoSessao"; b "Cobranca"; e "OutboxSessao";
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('recebiveis:'||p."clinicaId"::text,0));
 IF p."emissaoTx"<>txid_current() OR NOT admin_correcao_avulsa(p."atorId",p."clinicaId") THEN RAISE EXCEPTION 'Execucao exige admin e transacao atuais'; END IF;
 SELECT * INTO STRICT cfg FROM "ConfiguracaoAutomacaoAvulsa" WHERE id=p."configuracaoId" AND "clinicaId"=p."clinicaId";
 SELECT * INTO STRICT a FROM "AtivacaoAutomacaoAvulsa" WHERE id=p."ativacaoId" AND "configuracaoId"=cfg.id AND "clinicaId"=p."clinicaId";
 IF NOT admin_correcao_avulsa(cfg."autorId",p."clinicaId") OR NOT admin_correcao_avulsa(a."autorId",p."clinicaId") THEN RAISE EXCEPTION 'Autorizador revogado'; END IF;
 IF a."fonteConferida"<>p."fonteConferida" OR cfg."eventoId"<>p."eventoId" OR EXISTS(SELECT 1 FROM "ConfiguracaoAutomacaoAvulsa" n WHERE n."clinicaId"=cfg."clinicaId" AND n."eventoId"=cfg."eventoId" AND n.versao>cfg.versao) THEN RAISE EXCEPTION 'Fonte ou revisao de automacao obsoleta'; END IF;
 IF NOT EXISTS(SELECT 1 FROM "PoliticaFaturamentoClinica" WHERE "clinicaId"=p."clinicaId") OR EXISTS(SELECT 1 FROM itens_financeiros_sem_origem(p."clinicaId")) OR EXISTS(SELECT 1 FROM "Cobranca" c WHERE c."clinicaId"=p."clinicaId" AND NOT EXISTS(SELECT 1 FROM "ItemCobranca" i WHERE i."cobrancaId"=c.id)) OR conflito_mensal_cobertura_global(p."clinicaId") THEN RAISE EXCEPTION 'Legado ou cobertura pendente'; END IF;
 SELECT * INTO STRICT e FROM "OutboxSessao" WHERE id=p."eventoId" AND "clinicaId"=p."clinicaId" AND "sessaoId"=p."sessaoId" AND tipo='sessao_concluida';
 SELECT * INTO STRICT o FROM "OrigemFaturamentoSessao" WHERE "sessaoId"=p."sessaoId" AND "clinicaId"=p."clinicaId" AND "eventoId"=p."eventoId" AND tipo='avulsa' AND "cobrancaId"=p."cobrancaId" AND "itemCobrancaId"=p."itemCobrancaId" AND "autorId"=p."atorId" AND "chavePedido"=p."chavePedido" AND "motivoVinculo"='emissao_avulsa_conferida';
 SELECT * INTO STRICT b FROM "Cobranca" WHERE id=p."cobrancaId" AND "clinicaId"=p."clinicaId" AND "autorId"=p."atorId" AND "chavePedido"=p."chavePedido" AND "emissaoTx"=p."emissaoTx";
 IF b."pacienteId"::text<>cfg.condicoes->>'pacienteId' OR b.vencimento::text<>cfg.condicoes->>'vencimento' OR b."liquidoCentavos"<>(cfg.condicoes->>'valorCentavos')::int OR b."descontoCentavos"<>0 OR o."versaoSessao"<>(cfg.condicoes->>'versaoSessao')::int THEN RAISE EXCEPTION 'Condicoes da emissao divergentes'; END IF;
 IF (cfg.condicoes->'pagador'->>'tipo'='paciente' AND b."responsavelId" IS NOT NULL) OR (cfg.condicoes->'pagador'->>'tipo'='responsavel' AND b."responsavelId" IS DISTINCT FROM (cfg.condicoes->'pagador'->>'responsavelId')::uuid) THEN RAISE EXCEPTION 'Pagador divergente'; END IF;
 IF NOT EXISTS(SELECT 1 FROM "ItemCobranca" i JOIN "SnapshotPreco" s ON s.id=i."snapshotPrecoId" WHERE i.id=p."itemCobrancaId" AND i."cobrancaId"=b.id AND s."clinicaId"=p."clinicaId" AND s.conteudo->>'regraPrecoId'=cfg.condicoes->>'regraPrecoId' AND s.conteudo->>'servicoId'=cfg.condicoes->>'servicoId' AND s.conteudo->>'profissionalId'=cfg.condicoes->>'profissionalId') THEN RAISE EXCEPTION 'Fonte de preco divergente'; END IF;
 IF NOT EXISTS(SELECT 1 FROM "ProcessamentoConclusaoSessao" ack WHERE ack."eventoId"=p."eventoId" AND ack."clinicaId"=p."clinicaId" AND ack.estado='concluido' AND ack.resultado='coberto_por_avulsa' AND ack."referenciaId"=p."cobrancaId" AND ack.xmin::text=(txid_current()%4294967296)::text) THEN RAISE EXCEPTION 'Execucao exige ack atomico'; END IF;
 IF NOT EXISTS(SELECT 1 FROM "EventoExecucaoAutomacaoAvulsa" audit WHERE audit."clinicaId"=p."clinicaId" AND audit."atorId"=p."atorId" AND audit."execucaoId"=p.id AND audit."correlacaoId"=p."chavePedido" AND audit."emissaoTx"=txid_current()) THEN RAISE EXCEPTION 'Execucao exige auditoria atomica'; END IF;
END $$;
CREATE FUNCTION preservar_execucao_automacao_avulsa() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'Execucao automatica imutavel'; END IF;
 RETURN NEW;
END $$;
CREATE FUNCTION conferir_execucao_automacao_avulsa() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN PERFORM validar_execucao_automacao_avulsa(NEW); RETURN NULL; END $$;
CREATE TRIGGER "ExecucaoAutomacaoAvulsa_preservar" BEFORE INSERT OR UPDATE OR DELETE ON "ExecucaoAutomacaoAvulsa" FOR EACH ROW EXECUTE FUNCTION preservar_execucao_automacao_avulsa();
CREATE TRIGGER "ExecucaoAutomacaoAvulsa_sem_truncate" BEFORE TRUNCATE ON "ExecucaoAutomacaoAvulsa" FOR EACH STATEMENT EXECUTE FUNCTION impedir_mutacao_trilha();
CREATE CONSTRAINT TRIGGER "ExecucaoAutomacaoAvulsa_conferir" AFTER INSERT ON "ExecucaoAutomacaoAvulsa" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION conferir_execucao_automacao_avulsa();
CREATE FUNCTION proteger_evento_execucao_automacao() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'Auditoria de execucao imutavel'; END IF;
 IF NEW."emissaoTx"<>txid_current() OR NOT EXISTS(SELECT 1 FROM "ExecucaoAutomacaoAvulsa" x WHERE x.id=NEW."execucaoId" AND x."clinicaId"=NEW."clinicaId" AND x."atorId"=NEW."atorId" AND x."chavePedido"=NEW."correlacaoId" AND x."emissaoTx"=NEW."emissaoTx" AND x.xmin::text=(txid_current()%4294967296)::text) THEN RAISE EXCEPTION 'Auditoria sem execucao atual correspondente'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER "EventoExecucaoAutomacaoAvulsa_preservar" BEFORE INSERT OR UPDATE OR DELETE ON "EventoExecucaoAutomacaoAvulsa" FOR EACH ROW EXECUTE FUNCTION proteger_evento_execucao_automacao();
CREATE TRIGGER "EventoExecucaoAutomacaoAvulsa_sem_truncate" BEFORE TRUNCATE ON "EventoExecucaoAutomacaoAvulsa" FOR EACH STATEMENT EXECUTE FUNCTION impedir_mutacao_trilha();
REVOKE ALL ON "ExecucaoAutomacaoAvulsa","EventoExecucaoAutomacaoAvulsa" FROM PUBLIC;
