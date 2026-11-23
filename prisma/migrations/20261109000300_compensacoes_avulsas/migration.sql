BEGIN;
LOCK TABLE "Sessao","OrigemFaturamentoSessao" IN SHARE ROW EXCLUSIVE MODE;
CREATE FUNCTION admin_correcao_avulsa(uid uuid,cid uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
 SELECT EXISTS(SELECT 1 FROM "Usuario" u JOIN "UsuarioPerfil" up ON up."usuarioId"=u.id JOIN "Perfil" p ON p.id=up."perfilId" JOIN "Clinica" c ON c.id=u."clinicaId" WHERE u.id=uid AND u."clinicaId"=cid AND u.ativo AND u."desativadoEm" IS NULL AND c.ativa AND p.codigo='admin');
$$;
CREATE TABLE "AjusteOrigemAvulsa" (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 "clinicaId" uuid NOT NULL REFERENCES "Clinica"(id),
 "sessaoId" uuid NOT NULL REFERENCES "OrigemFaturamentoSessao"("sessaoId"),
 "autorizadorId" uuid NOT NULL REFERENCES "Usuario"(id),
 "chavePedido" uuid NOT NULL,
 "pedidoHash" char(64) NOT NULL CHECK("pedidoHash" ~ '^[a-f0-9]{64}$'),
 "anteriorId" uuid UNIQUE REFERENCES "AjusteOrigemAvulsa"(id),
 "versaoSessao" integer NOT NULL CHECK("versaoSessao" BETWEEN 2 AND 2147483646),
 anterior varchar(12) NOT NULL CHECK(anterior IN ('compareceu','faltou')),
 destino varchar(12) NOT NULL CHECK(destino IN ('compareceu','faltou','cancelado') AND destino<>anterior),
 motivo varchar(32) NOT NULL CHECK(motivo IN ('erro_registro','cancelamento_justificado')),
 "manterCobranca" boolean NOT NULL CHECK("manterCobranca"),
 "criadoEm" timestamptz(3) NOT NULL DEFAULT clock_timestamp(),
 UNIQUE("clinicaId","autorizadorId","chavePedido")
);
CREATE UNIQUE INDEX "AjusteOrigemAvulsa_raiz_idx" ON "AjusteOrigemAvulsa"("sessaoId","versaoSessao") WHERE "anteriorId" IS NULL;
CREATE INDEX "AjusteOrigemAvulsa_sessao_idx" ON "AjusteOrigemAvulsa"("sessaoId","versaoSessao");
CREATE TABLE "CompensacaoOrigemAvulsa" (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 "clinicaId" uuid NOT NULL REFERENCES "Clinica"(id),
 "sessaoId" uuid NOT NULL REFERENCES "OrigemFaturamentoSessao"("sessaoId"),
 "ajusteId" uuid NOT NULL UNIQUE REFERENCES "AjusteOrigemAvulsa"(id),
 "executorId" uuid NOT NULL REFERENCES "Usuario"(id),
 "transicaoId" uuid NOT NULL UNIQUE REFERENCES "TransicaoSessao"(id),
 "eventoId" uuid NOT NULL UNIQUE REFERENCES "OutboxSessao"(id),
 "versaoSessao" integer NOT NULL CHECK("versaoSessao">2),
 efeito varchar(24) NOT NULL CHECK(efeito IN ('retirar_cobertura','restabelecer_cobertura','manter_sem_cobertura')),
 "criadoEm" timestamptz(3) NOT NULL DEFAULT clock_timestamp(),
 UNIQUE("sessaoId","versaoSessao")
);
CREATE INDEX "CompensacaoOrigemAvulsa_clinica_idx" ON "CompensacaoOrigemAvulsa"("clinicaId","sessaoId","versaoSessao");
CREATE FUNCTION proteger_ajuste_origem_avulsa() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE s "Sessao"; o "OrigemFaturamentoSessao"; pai "AjusteOrigemAvulsa";
BEGIN
 IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'Aprovacao avulsa imutavel'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('recebiveis:'||NEW."clinicaId"::text,0));
 SELECT * INTO s FROM "Sessao" WHERE id=NEW."sessaoId" FOR SHARE;
 SELECT * INTO o FROM "OrigemFaturamentoSessao" WHERE "sessaoId"=s.id;
 IF NOT admin_correcao_avulsa(NEW."autorizadorId",NEW."clinicaId") OR s.id IS NULL OR o.tipo IS DISTINCT FROM 'avulsa' OR s."clinicaId"<>NEW."clinicaId" OR o."clinicaId"<>NEW."clinicaId" OR s.versao<>NEW."versaoSessao" OR s.status<>NEW.anterior THEN RAISE EXCEPTION 'Aprovacao avulsa fora do escopo ou versao'; END IF;
 IF NEW."anteriorId" IS NOT NULL THEN
  SELECT * INTO pai FROM "AjusteOrigemAvulsa" WHERE id=NEW."anteriorId";
  IF pai.id IS NULL OR (pai."sessaoId",pai."clinicaId",pai."versaoSessao") IS DISTINCT FROM (NEW."sessaoId",NEW."clinicaId",NEW."versaoSessao") OR EXISTS(SELECT 1 FROM "AjusteOrigemAvulsa" WHERE "anteriorId"=pai.id) OR EXISTS(SELECT 1 FROM "CompensacaoOrigemAvulsa" WHERE "ajusteId"=pai.id) THEN RAISE EXCEPTION 'Sucessora de aprovacao avulsa invalida'; END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER "AjusteOrigemAvulsa_preservar" BEFORE INSERT OR UPDATE OR DELETE ON "AjusteOrigemAvulsa" FOR EACH ROW EXECUTE FUNCTION proteger_ajuste_origem_avulsa();
CREATE OR REPLACE FUNCTION bloquear_reversao_avulsa_sem_compensacao() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM "OrigemFaturamentoSessao" WHERE "sessaoId"=OLD.id AND tipo='avulsa') THEN
  IF TG_OP='DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
 END IF;
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Origem avulsa exige preservar sessao e historico financeiro'; END IF;
 IF (NEW."pacienteId",NEW."profissionalId",NEW."servicoId",NEW.inicio,NEW.fim,NEW."clinicaId") IS DISTINCT FROM (OLD."pacienteId",OLD."profissionalId",OLD."servicoId",OLD.inicio,OLD.fim,OLD."clinicaId") THEN RAISE EXCEPTION 'Identidade avulsa preservada'; END IF;
 IF NEW.status=OLD.status THEN
  IF NEW.versao<>OLD.versao THEN RAISE EXCEPTION 'Versao avulsa exige correcao e compensacao'; END IF;
  RETURN NEW;
 END IF;
 IF NEW.versao<>OLD.versao+1 OR NOT EXISTS(SELECT 1 FROM "AjusteOrigemAvulsa" a WHERE a."sessaoId"=OLD.id AND a."clinicaId"=OLD."clinicaId" AND a."versaoSessao"=OLD.versao AND a.anterior=OLD.status AND a.destino=NEW.status AND a."manterCobranca" AND NOT EXISTS(SELECT 1 FROM "AjusteOrigemAvulsa" n WHERE n."anteriorId"=a.id) AND admin_correcao_avulsa(a."autorizadorId",a."clinicaId") AND NOT EXISTS(SELECT 1 FROM "CompensacaoOrigemAvulsa" c WHERE c."ajusteId"=a.id)) THEN RAISE EXCEPTION 'Origem avulsa exige compensacao e aprovacao atuais'; END IF;
 RETURN NEW;
END $$;
CREATE FUNCTION proteger_compensacao_origem_avulsa() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE a "AjusteOrigemAvulsa"; s "Sessao"; t "TransicaoSessao"; e "OutboxSessao"; esperado text;
BEGIN
 IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'Compensacao avulsa imutavel'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('recebiveis:'||NEW."clinicaId"::text,0));
 SELECT * INTO a FROM "AjusteOrigemAvulsa" WHERE id=NEW."ajusteId";
 SELECT * INTO s FROM "Sessao" WHERE id=NEW."sessaoId" FOR SHARE;
 SELECT * INTO t FROM "TransicaoSessao" WHERE id=NEW."transicaoId";
 SELECT * INTO e FROM "OutboxSessao" WHERE id=NEW."eventoId";
 esperado := CASE WHEN a.destino='compareceu' THEN 'restabelecer_cobertura' WHEN a.anterior='compareceu' THEN 'retirar_cobertura' ELSE 'manter_sem_cobertura' END;
 IF a.id IS NULL OR s.id IS NULL OR t.id IS NULL OR e.id IS NULL OR EXISTS(SELECT 1 FROM "AjusteOrigemAvulsa" n WHERE n."anteriorId"=a.id)
  OR NOT admin_correcao_avulsa(a."autorizadorId",NEW."clinicaId") OR NOT admin_correcao_avulsa(NEW."executorId",NEW."clinicaId")
  OR (a."sessaoId",t."sessaoId",e."sessaoId") IS DISTINCT FROM (s.id,s.id,s.id)
  OR (a."clinicaId",s."clinicaId",t."clinicaId",e."clinicaId") IS DISTINCT FROM (NEW."clinicaId",NEW."clinicaId",NEW."clinicaId",NEW."clinicaId")
  OR a."versaoSessao"+1<>NEW."versaoSessao" OR s.versao<>NEW."versaoSessao" OR t.versao<>NEW."versaoSessao" OR e."versaoSessao"<>NEW."versaoSessao"
  OR s.status<>a.destino OR t.anterior<>a.anterior OR t.atual<>a.destino OR NOT t.correcao OR t."atorId"<>NEW."executorId"
  OR e.tipo<>'conclusao_corrigida' OR e."chaveNegocio"<>'correcao:'||s.id::text||':'||NEW."versaoSessao"::text OR NEW.efeito<>esperado
 THEN RAISE EXCEPTION 'Compensacao avulsa diverge da aprovacao, sessao ou evento'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER "CompensacaoOrigemAvulsa_preservar" BEFORE INSERT OR UPDATE OR DELETE ON "CompensacaoOrigemAvulsa" FOR EACH ROW EXECUTE FUNCTION proteger_compensacao_origem_avulsa();
CREATE FUNCTION conferir_compensacao_avulsa_sessao() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.status<>OLD.status AND EXISTS(SELECT 1 FROM "OrigemFaturamentoSessao" WHERE "sessaoId"=NEW.id AND tipo='avulsa' AND "versaoSessao"<NEW.versao) AND NOT EXISTS(SELECT 1 FROM "CompensacaoOrigemAvulsa" c JOIN "AjusteOrigemAvulsa" a ON a.id=c."ajusteId" WHERE c."sessaoId"=NEW.id AND c."clinicaId"=NEW."clinicaId" AND c."versaoSessao"=NEW.versao AND a."versaoSessao"=OLD.versao AND a.anterior=OLD.status AND a.destino=NEW.status) THEN RAISE EXCEPTION 'Correcao avulsa exige compensacao atomica'; END IF;
 RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER "Sessao_compensacao_avulsa_atomica" AFTER UPDATE ON "Sessao" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION conferir_compensacao_avulsa_sessao();
ALTER TABLE "EventoFinanceiro" DROP CONSTRAINT "EventoFinanceiro_recurso_check";
ALTER TABLE "EventoFinanceiro" ADD CONSTRAINT "EventoFinanceiro_recurso_check" CHECK(recurso IN ('regra_preco','snapshot_preco','cobranca','pagamento','estorno_pagamento','pacote','mensalidade','competencia_mensalidade','origem_sessao','ajuste_origem_mensal','compensacao_mensal','ajuste_origem_avulsa','compensacao_avulsa'));
CREATE INDEX "EventoFinanceiro_compensacao_avulsa_idx" ON "EventoFinanceiro"(recurso,"registroId","correlacaoId") WHERE recurso IN ('ajuste_origem_avulsa','compensacao_avulsa');
CREATE FUNCTION conferir_auditoria_compensacao_avulsa() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE recurso_esperado text; autor uuid; correlacao uuid;
BEGIN
 IF TG_TABLE_NAME='AjusteOrigemAvulsa' THEN recurso_esperado:='ajuste_origem_avulsa';autor:=NEW."autorizadorId";correlacao:=NEW."chavePedido"; ELSE recurso_esperado:='compensacao_avulsa';autor:=NEW."executorId";correlacao:=NEW."eventoId"; END IF;
 IF NOT admin_correcao_avulsa(autor,NEW."clinicaId") THEN RAISE EXCEPTION 'Aprovacao ou compensacao avulsa exige admin ativo no fechamento'; END IF;
 IF TG_TABLE_NAME='CompensacaoOrigemAvulsa' THEN
  IF NOT EXISTS(SELECT 1 FROM "AjusteOrigemAvulsa" a WHERE a.id=NEW."ajusteId" AND admin_correcao_avulsa(a."autorizadorId",NEW."clinicaId")) THEN RAISE EXCEPTION 'Autorizacao avulsa revogada no fechamento'; END IF;
 END IF;
 IF NOT EXISTS(SELECT 1 FROM "EventoFinanceiro" e WHERE e.recurso=recurso_esperado AND e."registroId"=NEW.id AND e."clinicaId"=NEW."clinicaId" AND e."atorId"=autor AND e."correlacaoId"=correlacao AND e.acao='aplicar' AND e.xmin::text=(txid_current()%4294967296)::text) THEN RAISE EXCEPTION 'Compensacao ou aprovacao exige auditoria na mesma transacao'; END IF;
 RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER "AjusteOrigemAvulsa_auditoria" AFTER INSERT ON "AjusteOrigemAvulsa" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION conferir_auditoria_compensacao_avulsa();
CREATE CONSTRAINT TRIGGER "CompensacaoOrigemAvulsa_auditoria" AFTER INSERT ON "CompensacaoOrigemAvulsa" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION conferir_auditoria_compensacao_avulsa();
REVOKE ALL ON "AjusteOrigemAvulsa","CompensacaoOrigemAvulsa" FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION admin_correcao_avulsa(uuid,uuid) FROM PUBLIC;
COMMIT;
