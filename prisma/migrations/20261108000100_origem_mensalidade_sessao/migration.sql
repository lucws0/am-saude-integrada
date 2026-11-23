BEGIN;
LOCK TABLE "Sessao","MovimentoPacote","OutboxSessao","OrigemFaturamentoSessao" IN SHARE ROW EXCLUSIVE MODE;
ALTER TABLE "OrigemFaturamentoSessao" DROP CONSTRAINT "OrigemFaturamentoSessao_tipo_check";
ALTER TABLE "OrigemFaturamentoSessao" ALTER COLUMN "pacoteId" DROP NOT NULL;
ALTER TABLE "OrigemFaturamentoSessao" ALTER COLUMN "consumoId" DROP NOT NULL;
ALTER TABLE "OrigemFaturamentoSessao" ADD COLUMN "competenciaMensalidadeId" uuid REFERENCES "CompetenciaMensalidade"(id),
 ADD COLUMN "cobrancaId" uuid REFERENCES "Cobranca"(id),
 ADD COLUMN "autorId" uuid REFERENCES "Usuario"(id);
ALTER TABLE "OrigemFaturamentoSessao" ADD CONSTRAINT "OrigemFaturamentoSessao_tipo_check" CHECK(
 (tipo='pacote' AND "pacoteId" IS NOT NULL AND "consumoId" IS NOT NULL AND "competenciaMensalidadeId" IS NULL AND "cobrancaId" IS NULL AND "autorId" IS NULL)
 OR (tipo='mensalidade' AND "pacoteId" IS NULL AND "consumoId" IS NULL AND "competenciaMensalidadeId" IS NOT NULL AND "cobrancaId" IS NOT NULL AND "autorId" IS NOT NULL));
CREATE INDEX "OrigemFaturamentoSessao_competencia_idx" ON "OrigemFaturamentoSessao"("competenciaMensalidadeId");
CREATE INDEX "OrigemFaturamentoSessao_cobranca_idx" ON "OrigemFaturamentoSessao"("cobrancaId");
-- O guard de pacote existente continua validando sua modalidade; nenhuma linha é reescrita.
DROP TRIGGER "OrigemFaturamentoSessao_preservar" ON "OrigemFaturamentoSessao";
CREATE TRIGGER "OrigemFaturamentoSessao_pacote" BEFORE INSERT ON "OrigemFaturamentoSessao" FOR EACH ROW WHEN (NEW.tipo='pacote') EXECUTE FUNCTION proteger_origem_faturamento_sessao();
CREATE FUNCTION proteger_origem_mensalidade_sessao() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE s "Sessao"; e "OutboxSessao"; m "CompetenciaMensalidade"; c "ContratoMensalidade"; dia date; fim date;
BEGIN
 IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'Origem de faturamento imutavel'; END IF;
 IF NEW.tipo<>'mensalidade' THEN RETURN NEW; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('recebiveis:'||NEW."clinicaId"::text,0));
 SELECT * INTO s FROM "Sessao" WHERE id=NEW."sessaoId" FOR SHARE;
 SELECT * INTO e FROM "OutboxSessao" WHERE id=NEW."eventoId";
 SELECT * INTO m FROM "CompetenciaMensalidade" WHERE id=NEW."competenciaMensalidadeId";
 SELECT * INTO c FROM "ContratoMensalidade" WHERE id=m."contratoId";
 IF s.id IS NULL OR e.id IS NULL OR m.id IS NULL OR c.id IS NULL OR NEW."pacoteId" IS NOT NULL OR NEW."consumoId" IS NOT NULL
  OR (s."clinicaId",e."clinicaId",m."clinicaId",c."clinicaId") IS DISTINCT FROM (NEW."clinicaId",NEW."clinicaId",NEW."clinicaId",NEW."clinicaId")
  OR (s."pacienteId",s."profissionalId",s."servicoId") IS DISTINCT FROM (c."pacienteId",c."profissionalId",c."servicoId")
  OR s.status<>'compareceu' OR s.versao<>NEW."versaoSessao" OR e."sessaoId"<>s.id OR e.tipo<>'sessao_concluida'
  OR e."chaveNegocio"<>'conclusao:'||s.id::text OR e."versaoSessao"<>NEW."versaoSessao"
 THEN RAISE EXCEPTION 'Origem mensal diverge da sessao ou conclusao'; END IF;
 IF NOT EXISTS(SELECT 1 FROM "Usuario" u JOIN "UsuarioPerfil" up ON up."usuarioId"=u.id JOIN "Perfil" p ON p.id=up."perfilId" JOIN "Clinica" cl ON cl.id=u."clinicaId" WHERE u.id=NEW."autorId" AND u."clinicaId"=NEW."clinicaId" AND u.ativo AND u."desativadoEm" IS NULL AND cl.ativa AND p.codigo IN ('admin','financeiro')) THEN RAISE EXCEPTION 'Origem mensal nao autorizada'; END IF;
 SELECT (s.inicio AT TIME ZONE "fusoHorario")::date INTO dia FROM "Clinica" WHERE id=NEW."clinicaId";
 SELECT LEAST(c."terminaEm",f."encerraEm") INTO fim FROM (SELECT 1) base LEFT JOIN "EncerramentoMensalidade" f ON f."contratoId"=c.id;
 IF m.competencia<>to_char(dia,'YYYY-MM') OR dia<m."iniciaEm" OR dia>m."terminaEm" OR dia<c."iniciaEm" OR (fim IS NOT NULL AND dia>fim)
 THEN RAISE EXCEPTION 'Sessao fora da competencia ou vigencia mensal'; END IF;
 IF NOT EXISTS(SELECT 1 FROM "ItemCobranca" i JOIN "Cobranca" b ON b.id=i."cobrancaId" WHERE i."competenciaMensalidadeId"=m.id AND b.id=NEW."cobrancaId" AND b."clinicaId"=NEW."clinicaId")
  OR EXISTS(SELECT 1 FROM "CancelamentoCobranca" WHERE "cobrancaId"=NEW."cobrancaId")
 THEN RAISE EXCEPTION 'Origem mensal exige cobranca valida da competencia'; END IF;
 IF EXISTS(SELECT 1 FROM (SELECT DISTINCT ON ("pacoteId") tipo FROM "MovimentoPacote" WHERE "sessaoId"=s.id ORDER BY "pacoteId",sequencia DESC) x WHERE tipo IN ('reserva','consumo')) THEN RAISE EXCEPTION 'Sessao ja coberta por pacote'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER "OrigemFaturamentoSessao_mensal" BEFORE INSERT OR UPDATE OR DELETE ON "OrigemFaturamentoSessao" FOR EACH ROW EXECUTE FUNCTION proteger_origem_mensalidade_sessao();
ALTER TABLE "EventoFinanceiro" DROP CONSTRAINT "EventoFinanceiro_recurso_check";
ALTER TABLE "EventoFinanceiro" ADD CONSTRAINT "EventoFinanceiro_recurso_check" CHECK(recurso IN ('regra_preco','snapshot_preco','cobranca','pagamento','estorno_pagamento','pacote','mensalidade','competencia_mensalidade','origem_sessao'));
CREATE INDEX "EventoFinanceiro_origem_sessao_idx" ON "EventoFinanceiro"("registroId","correlacaoId") WHERE recurso='origem_sessao';
CREATE FUNCTION conferir_auditoria_origem_mensal() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.tipo='mensalidade' AND NOT EXISTS(SELECT 1 FROM "EventoFinanceiro" e WHERE e.recurso='origem_sessao' AND e."registroId"=NEW."sessaoId" AND e."correlacaoId"=NEW."eventoId" AND e."clinicaId"=NEW."clinicaId" AND e."atorId"=NEW."autorId" AND e.acao='aplicar' AND e.xmin::text=(txid_current()%4294967296)::text) THEN RAISE EXCEPTION 'Origem mensal exige auditoria na mesma transacao'; END IF;
 RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER "OrigemFaturamentoSessao_auditoria_mensal" AFTER INSERT ON "OrigemFaturamentoSessao" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION conferir_auditoria_origem_mensal();
CREATE FUNCTION bloquear_pacote_em_origem_mensal() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.tipo IN ('reserva','consumo') THEN
  PERFORM pg_advisory_xact_lock(hashtextextended('recebiveis:'||NEW."clinicaId"::text,0));
  IF EXISTS(SELECT 1 FROM "OrigemFaturamentoSessao" WHERE "sessaoId"=NEW."sessaoId" AND tipo='mensalidade') THEN RAISE EXCEPTION 'Sessao possui origem mensal'; END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER "MovimentoPacote_origem_mensal" BEFORE INSERT ON "MovimentoPacote" FOR EACH ROW EXECUTE FUNCTION bloquear_pacote_em_origem_mensal();
-- Não liberar reversão/cancelamento sem a compensação de T-5.5d.
CREATE FUNCTION bloquear_reversao_mensal_sem_compensacao() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF EXISTS(SELECT 1 FROM "OrigemFaturamentoSessao" WHERE "sessaoId"=OLD.id AND tipo='mensalidade') AND
  (NEW.status<>'compareceu' OR (NEW."pacienteId",NEW."profissionalId",NEW."servicoId",NEW.inicio,NEW.fim,NEW."clinicaId") IS DISTINCT FROM (OLD."pacienteId",OLD."profissionalId",OLD."servicoId",OLD.inicio,OLD.fim,OLD."clinicaId")) THEN RAISE EXCEPTION 'Origem mensal exige compensacao antes de corrigir sessao'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER "Sessao_compensacao_mensal" BEFORE UPDATE ON "Sessao" FOR EACH ROW EXECUTE FUNCTION bloquear_reversao_mensal_sem_compensacao();
CREATE FUNCTION bloquear_cancelamento_mensal_usado() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('recebiveis:'||NEW."clinicaId"::text,0));
 IF EXISTS(SELECT 1 FROM "OrigemFaturamentoSessao" WHERE "cobrancaId"=NEW."cobrancaId" AND tipo='mensalidade') THEN RAISE EXCEPTION 'Cobranca mensal vinculada exige compensacao'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER "CancelamentoCobranca_origem_mensal" BEFORE INSERT ON "CancelamentoCobranca" FOR EACH ROW EXECUTE FUNCTION bloquear_cancelamento_mensal_usado();
COMMIT;
