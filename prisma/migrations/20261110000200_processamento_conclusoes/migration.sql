BEGIN;
LOCK TABLE "Sessao","OutboxSessao","OrigemFaturamentoSessao" IN SHARE ROW EXCLUSIVE MODE;
CREATE TABLE "ProcessamentoConclusaoSessao" (
 "eventoId" uuid PRIMARY KEY REFERENCES "OutboxSessao"(id), "clinicaId" uuid NOT NULL REFERENCES "Clinica"(id),
 "sessaoId" uuid NOT NULL REFERENCES "Sessao"(id), "atorId" uuid NOT NULL REFERENCES "Usuario"(id),
 "tentativaId" uuid NOT NULL UNIQUE, "pedidoHash" char(64) NOT NULL CHECK("pedidoHash" ~ '^[a-f0-9]{64}$'),
 versao integer NOT NULL DEFAULT 1 CHECK(versao BETWEEN 1 AND 2147483646), estado varchar(12) NOT NULL CHECK(estado IN ('pendente','falha','concluido')),
 resultado varchar(40) CHECK(resultado IN ('evento_superado','coberto_por_pacote','coberto_por_mensalidade','coberto_por_avulsa','compensacao_pacote_registrada','compensacao_mensal_registrada','compensacao_avulsa_registrada')),
 "referenciaId" uuid, codigo varchar(32) CHECK(codigo IN ('cobertura_pendente','compensacao_pendente','contexto_divergente','auditoria_indisponivel','concorrencia','operacao_indisponivel')),
 "tentativasSemConclusao" integer NOT NULL DEFAULT 0 CHECK("tentativasSemConclusao" BETWEEN 0 AND 20), "tentarApos" timestamptz(3),
 "versaoSessao" integer NOT NULL CHECK("versaoSessao">0), "statusSessao" varchar(12) NOT NULL CHECK("statusSessao" IN ('agendado','confirmado','compareceu','faltou','cancelado','remarcado')),
 "criadoEm" timestamptz(3) NOT NULL DEFAULT clock_timestamp(), "atualizadoEm" timestamptz(3) NOT NULL,
 CHECK((estado='concluido' AND resultado IS NOT NULL AND codigo IS NULL AND "tentarApos" IS NULL AND "tentativasSemConclusao"=0 AND ((resultado='evento_superado' AND "referenciaId" IS NULL) OR (resultado<>'evento_superado' AND "referenciaId" IS NOT NULL)))
  OR (estado<>'concluido' AND resultado IS NULL AND "referenciaId" IS NULL AND codigo IS NOT NULL AND "tentarApos">"atualizadoEm" AND "tentativasSemConclusao">0))
);
CREATE INDEX "ProcessamentoConclusaoSessao_fila_idx" ON "ProcessamentoConclusaoSessao"("clinicaId",estado,"tentarApos");
CREATE FUNCTION autor_processamento_conclusao(uid uuid,cid uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
 SELECT EXISTS(SELECT 1 FROM "Usuario" u JOIN "Clinica" c ON c.id=u."clinicaId" JOIN "UsuarioPerfil" up ON up."usuarioId"=u.id JOIN "Perfil" p ON p.id=up."perfilId" WHERE u.id=uid AND u."clinicaId"=cid AND u.ativo AND u."desativadoEm" IS NULL AND c.ativa AND p.codigo IN ('admin','financeiro'));
$$;
CREATE FUNCTION manual_pendente_conclusao(sid uuid,cid uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
 SELECT EXISTS(SELECT 1 FROM "Sessao" s JOIN "Cobranca" c ON c."pacienteId"=s."pacienteId" AND c."clinicaId"=s."clinicaId" JOIN "ItemCobranca" i ON i."cobrancaId"=c.id JOIN "SnapshotPreco" p ON p.id=i."snapshotPrecoId"
  WHERE s.id=sid AND s."clinicaId"=cid AND p."clinicaId"=cid AND p."servicoId"=s."servicoId" AND p."profissionalId"=s."profissionalId" AND i."competenciaMensalidadeId" IS NULL
   AND NOT EXISTS(SELECT 1 FROM "OrigemFaturamentoSessao" o WHERE o."itemCobrancaId"=i.id) AND NOT EXISTS(SELECT 1 FROM "Pacote" x WHERE x."itemCobrancaId"=i.id));
$$;
CREATE FUNCTION validar_processamento_conclusao(p "ProcessamentoConclusaoSessao") RETURNS void LANGUAGE plpgsql AS $$
DECLARE e "OutboxSessao"; s "Sessao"; o "OrigemFaturamentoSessao"; n bigint; mensal boolean;
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('recebiveis:'||p."clinicaId"::text,0));
 SELECT * INTO e FROM "OutboxSessao" WHERE id=p."eventoId";
 SELECT * INTO s FROM "Sessao" WHERE id=p."sessaoId" FOR SHARE;
 IF e.id IS NULL OR s.id IS NULL OR (e."clinicaId",s."clinicaId",e."sessaoId",s.versao,s.status) IS DISTINCT FROM (p."clinicaId",p."clinicaId",s.id,p."versaoSessao",p."statusSessao")
  OR NOT autor_processamento_conclusao(p."atorId",p."clinicaId")
 THEN RAISE EXCEPTION 'Processamento de conclusao fora do contexto ou nao autorizado'; END IF;
 IF p.estado<>'concluido' THEN RETURN; END IF;
 IF e."versaoSessao">s.versao OR e."chaveNegocio" IS DISTINCT FROM (CASE WHEN e.tipo='sessao_concluida' THEN 'conclusao:'||s.id::text ELSE 'correcao:'||s.id::text||':'||e."versaoSessao"::text END) THEN RAISE EXCEPTION 'Confirmacao exige evento canonico valido'; END IF;
 SELECT * INTO o FROM "OrigemFaturamentoSessao" WHERE "sessaoId"=s.id AND "clinicaId"=p."clinicaId";
 IF p.resultado='evento_superado' THEN
  IF e.tipo<>'sessao_concluida' OR e."versaoSessao">=s.versao OR NOT EXISTS(SELECT 1 FROM "OutboxSessao" c WHERE c."sessaoId"=s.id AND c."clinicaId"=p."clinicaId" AND c.tipo='conclusao_corrigida' AND c."versaoSessao"=s.versao AND c."chaveNegocio"='correcao:'||s.id::text||':'||s.versao::text) THEN RAISE EXCEPTION 'Evento nao foi superado por correcao registrada'; END IF;
 ELSIF p.resultado IN ('coberto_por_pacote','coberto_por_mensalidade','coberto_por_avulsa') THEN
  IF e.tipo<>'sessao_concluida' OR s.status<>'compareceu' OR s.versao<>e."versaoSessao" OR o."eventoId" IS DISTINCT FROM e.id OR o."versaoSessao" IS DISTINCT FROM e."versaoSessao" THEN RAISE EXCEPTION 'Confirmacao sem origem da conclusao atual'; END IF;
  SELECT count(*) INTO n FROM (SELECT DISTINCT ON ("pacoteId") id,tipo,"pacoteId" FROM "MovimentoPacote" WHERE "sessaoId"=s.id AND "clinicaId"=p."clinicaId" ORDER BY "pacoteId",sequencia DESC) x WHERE x.tipo IN ('reserva','consumo');
  SELECT EXISTS(SELECT 1 FROM "ContratoMensalidade" c LEFT JOIN "EncerramentoMensalidade" f ON f."contratoId"=c.id JOIN "Clinica" cl ON cl.id=c."clinicaId"
   WHERE c."clinicaId"=p."clinicaId" AND (c."pacienteId",c."profissionalId",c."servicoId")=(s."pacienteId",s."profissionalId",s."servicoId") AND c."iniciaEm"<=(s.inicio AT TIME ZONE cl."fusoHorario")::date AND (LEAST(c."terminaEm",f."encerraEm") IS NULL OR LEAST(c."terminaEm",f."encerraEm")>=(s.inicio AT TIME ZONE cl."fusoHorario")::date)) INTO mensal;
  IF p.resultado='coberto_por_pacote' THEN
   IF o.tipo IS DISTINCT FROM 'pacote' OR o."consumoId" IS DISTINCT FROM p."referenciaId" OR n<>1 OR mensal OR NOT EXISTS(SELECT 1 FROM "MovimentoPacote" m WHERE m.id=p."referenciaId" AND m."pacoteId"=o."pacoteId" AND m.tipo='consumo' AND m."sessaoId"=s.id AND NOT EXISTS(SELECT 1 FROM "MovimentoPacote" x WHERE x."sessaoId"=s.id AND x."pacoteId"=m."pacoteId" AND x.sequencia>m.sequencia)) THEN RAISE EXCEPTION 'Confirmacao diverge do consumo de pacote'; END IF;
  ELSIF p.resultado='coberto_por_mensalidade' THEN
   IF o.tipo IS DISTINCT FROM 'mensalidade' OR o."competenciaMensalidadeId" IS DISTINCT FROM p."referenciaId" OR n<>0 THEN RAISE EXCEPTION 'Confirmacao diverge da origem mensal'; END IF;
   IF EXISTS(SELECT 1 FROM "OrigemFaturamentoSessao" x WHERE x."sessaoId"=s.id AND x.xmin::text=(txid_current()%4294967296)::text) AND manual_pendente_conclusao(s.id,p."clinicaId") THEN RAISE EXCEPTION 'Nova origem mensal exige conciliar cobranca manual pendente'; END IF;
  ELSE
   IF o.tipo IS DISTINCT FROM 'avulsa' OR o."cobrancaId" IS DISTINCT FROM p."referenciaId" OR n<>0 OR mensal THEN RAISE EXCEPTION 'Confirmacao diverge da origem avulsa'; END IF;
  END IF;
 ELSIF e.tipo<>'conclusao_corrigida' THEN RAISE EXCEPTION 'Compensacao exige evento de correcao';
 ELSIF p.resultado='compensacao_mensal_registrada' THEN
  IF o.tipo IS DISTINCT FROM 'mensalidade' OR NOT EXISTS(SELECT 1 FROM "CompensacaoOrigemMensal" c WHERE c.id=p."referenciaId" AND c."eventoId"=e.id AND c."sessaoId"=s.id AND c."clinicaId"=p."clinicaId" AND c."versaoSessao"=e."versaoSessao") THEN RAISE EXCEPTION 'Confirmacao sem compensacao mensal correspondente'; END IF;
 ELSIF p.resultado='compensacao_avulsa_registrada' THEN
  IF o.tipo IS DISTINCT FROM 'avulsa' OR NOT EXISTS(SELECT 1 FROM "CompensacaoOrigemAvulsa" c WHERE c.id=p."referenciaId" AND c."eventoId"=e.id AND c."sessaoId"=s.id AND c."clinicaId"=p."clinicaId" AND c."versaoSessao"=e."versaoSessao") THEN RAISE EXCEPTION 'Confirmacao sem compensacao avulsa correspondente'; END IF;
 ELSE
  IF o.tipo IS DISTINCT FROM 'pacote' OR NOT EXISTS(SELECT 1 FROM "MovimentoPacote" m JOIN "AjustePacote" a ON a.id=m."ajusteId" JOIN "TransicaoSessao" t ON t."sessaoId"=s.id AND t.versao=e."versaoSessao"
   WHERE m.id=p."referenciaId" AND m.tipo='devolucao' AND m."sessaoId"=s.id AND m."clinicaId"=p."clinicaId" AND m."pacoteId"=o."pacoteId" AND a."clinicaId"=p."clinicaId" AND a."consumoId"=o."consumoId" AND a."versaoSessao"+1=e."versaoSessao" AND a.destino=t.atual AND t.anterior='compareceu' AND t.correcao AND t."clinicaId"=p."clinicaId") THEN RAISE EXCEPTION 'Confirmacao sem devolucao aprovada de pacote correspondente'; END IF;
 END IF;
END $$;
CREATE FUNCTION proteger_processamento_conclusao() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Processamento de conclusao nao pode ser excluido'; END IF;
 IF TG_OP='UPDATE' THEN
  IF OLD.estado='concluido' OR (NEW."eventoId",NEW."clinicaId",NEW."sessaoId",NEW."criadoEm") IS DISTINCT FROM (OLD."eventoId",OLD."clinicaId",OLD."sessaoId",OLD."criadoEm") OR NEW.versao<>OLD.versao+1 OR NEW."tentativaId"=OLD."tentativaId" OR NEW."atualizadoEm"<OLD."atualizadoEm"
   OR (NEW.estado<>'concluido' AND NEW."tentativasSemConclusao"<>LEAST(20,OLD."tentativasSemConclusao"+1)) THEN RAISE EXCEPTION 'Processamento concluido imutavel ou versao de tentativa invalida'; END IF;
 ELSIF NEW.versao<>1 OR (NEW.estado<>'concluido' AND NEW."tentativasSemConclusao"<>1) THEN RAISE EXCEPTION 'Primeira tentativa de processamento invalida'; END IF;
 PERFORM validar_processamento_conclusao(NEW);
 RETURN NEW;
END $$;
CREATE TRIGGER "ProcessamentoConclusaoSessao_preservar" BEFORE INSERT OR UPDATE OR DELETE ON "ProcessamentoConclusaoSessao" FOR EACH ROW EXECUTE FUNCTION proteger_processamento_conclusao();
CREATE FUNCTION conferir_auditoria_processamento_conclusao() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 PERFORM validar_processamento_conclusao(NEW);
 IF NOT EXISTS(SELECT 1 FROM "EventoFinanceiro" e WHERE e.recurso='processamento_sessao' AND e.acao='aplicar' AND e."registroId"=NEW."eventoId" AND e."clinicaId"=NEW."clinicaId" AND e."atorId"=NEW."atorId" AND e."correlacaoId"=NEW."tentativaId" AND e.xmin::text=(txid_current()%4294967296)::text) THEN RAISE EXCEPTION 'Processamento exige auditoria nova na mesma transacao'; END IF;
 RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER "ProcessamentoConclusaoSessao_auditoria" AFTER INSERT OR UPDATE ON "ProcessamentoConclusaoSessao" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION conferir_auditoria_processamento_conclusao();
ALTER TABLE "EventoFinanceiro" DROP CONSTRAINT "EventoFinanceiro_recurso_check";
ALTER TABLE "EventoFinanceiro" ADD CONSTRAINT "EventoFinanceiro_recurso_check" CHECK(recurso IN ('regra_preco','snapshot_preco','cobranca','pagamento','estorno_pagamento','pacote','mensalidade','competencia_mensalidade','origem_sessao','ajuste_origem_mensal','compensacao_mensal','ajuste_origem_avulsa','compensacao_avulsa','aprovar_cancel_avulsa','cancelamento_avulsa','aprov_cancel_recebida','cancel_avulsa_recebida','processamento_sessao'));
REVOKE ALL ON "ProcessamentoConclusaoSessao" FROM PUBLIC;
COMMIT;
