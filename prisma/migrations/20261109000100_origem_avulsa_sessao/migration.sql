BEGIN;
LOCK TABLE "Sessao","MovimentoPacote","OutboxSessao","OrigemFaturamentoSessao","ItemCobranca","Pacote","CancelamentoCobranca" IN SHARE ROW EXCLUSIVE MODE;
ALTER TABLE "OrigemFaturamentoSessao"
 ADD COLUMN "itemCobrancaId" uuid REFERENCES "ItemCobranca"(id),
 ADD COLUMN "chavePedido" uuid,
 ADD COLUMN "pedidoHash" char(64),
 ADD COLUMN "motivoVinculo" varchar(40),
 ADD COLUMN "confirmacaoVinculo" boolean;
CREATE UNIQUE INDEX "OrigemFaturamentoSessao_itemCobrancaId_key" ON "OrigemFaturamentoSessao"("itemCobrancaId");
CREATE UNIQUE INDEX "OrigemFaturamentoSessao_clinicaId_autorId_chavePedido_key" ON "OrigemFaturamentoSessao"("clinicaId","autorId","chavePedido");
CREATE UNIQUE INDEX "OrigemFaturamentoSessao_avulsa_cobranca_key" ON "OrigemFaturamentoSessao"("cobrancaId") WHERE tipo='avulsa';
ALTER TABLE "OrigemFaturamentoSessao" DROP CONSTRAINT "OrigemFaturamentoSessao_tipo_check";
ALTER TABLE "OrigemFaturamentoSessao" ADD CONSTRAINT "OrigemFaturamentoSessao_tipo_check" CHECK (
 (tipo IN ('pacote','mensalidade') AND "itemCobrancaId" IS NULL AND "chavePedido" IS NULL AND "pedidoHash" IS NULL AND "motivoVinculo" IS NULL AND "confirmacaoVinculo" IS NULL AND (
  (tipo='pacote' AND "pacoteId" IS NOT NULL AND "consumoId" IS NOT NULL AND "competenciaMensalidadeId" IS NULL AND "cobrancaId" IS NULL AND "autorId" IS NULL)
  OR (tipo='mensalidade' AND "pacoteId" IS NULL AND "consumoId" IS NULL AND "competenciaMensalidadeId" IS NOT NULL AND "cobrancaId" IS NOT NULL AND "autorId" IS NOT NULL)))
 OR (tipo='avulsa' AND "pacoteId" IS NULL AND "consumoId" IS NULL AND "competenciaMensalidadeId" IS NULL AND "cobrancaId" IS NOT NULL AND "autorId" IS NOT NULL
  AND "itemCobrancaId" IS NOT NULL AND "chavePedido" IS NOT NULL AND "pedidoHash" IS NOT NULL AND "pedidoHash" ~ '^[0-9a-f]{64}$'
  AND "motivoVinculo" IS NOT NULL AND "motivoVinculo"='cobranca_manual_correspondente' AND "confirmacaoVinculo" IS TRUE));
-- Não reescreve origens anteriores. O trigger mensal existente preserva toda origem contra UPDATE/DELETE.
CREATE FUNCTION validar_origem_avulsa(o "OrigemFaturamentoSessao") RETURNS void LANGUAGE plpgsql AS $$
DECLARE s "Sessao"; e "OutboxSessao"; i "ItemCobranca"; c "Cobranca"; p "SnapshotPreco"; dia date;
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('recebiveis:'||o."clinicaId"::text,0));
 SELECT * INTO s FROM "Sessao" WHERE id=o."sessaoId" FOR SHARE;
 SELECT * INTO e FROM "OutboxSessao" WHERE id=o."eventoId";
 SELECT * INTO i FROM "ItemCobranca" WHERE id=o."itemCobrancaId";
 SELECT * INTO c FROM "Cobranca" WHERE id=i."cobrancaId";
 SELECT * INTO p FROM "SnapshotPreco" WHERE id=i."snapshotPrecoId";
 IF s.id IS NULL OR e.id IS NULL OR i.id IS NULL OR c.id IS NULL OR p.id IS NULL
  OR (s."clinicaId",e."clinicaId",c."clinicaId",p."clinicaId") IS DISTINCT FROM (o."clinicaId",o."clinicaId",o."clinicaId",o."clinicaId")
  OR (c."pacienteId",p."profissionalId",p."servicoId") IS DISTINCT FROM (s."pacienteId",s."profissionalId",s."servicoId")
  OR s.status<>'compareceu' OR s.versao<>o."versaoSessao" OR e."sessaoId"<>s.id OR e.tipo<>'sessao_concluida'
  OR e."chaveNegocio"<>'conclusao:'||s.id::text OR e."versaoSessao"<>o."versaoSessao"
  OR c.id<>o."cobrancaId" OR i.quantidade<>1 OR i."competenciaMensalidadeId" IS NOT NULL
  OR (SELECT count(*) FROM "ItemCobranca" WHERE "cobrancaId"=c.id)<>1
  OR c."brutoCentavos"<>i."valorCentavos"
  OR EXISTS(SELECT 1 FROM "Pacote" WHERE "itemCobrancaId"=i.id)
  OR EXISTS(SELECT 1 FROM "CancelamentoCobranca" WHERE "cobrancaId"=c.id)
 THEN RAISE EXCEPTION 'Origem avulsa diverge da sessao ou cobranca individual'; END IF;
 IF NOT EXISTS(SELECT 1 FROM "Usuario" u JOIN "UsuarioPerfil" up ON up."usuarioId"=u.id JOIN "Perfil" pf ON pf.id=up."perfilId" JOIN "Clinica" cl ON cl.id=u."clinicaId"
  WHERE u.id=o."autorId" AND u."clinicaId"=o."clinicaId" AND u.ativo AND u."desativadoEm" IS NULL AND cl.ativa AND pf.codigo IN ('admin','financeiro')) THEN RAISE EXCEPTION 'Origem avulsa nao autorizada'; END IF;
 IF EXISTS(SELECT 1 FROM (SELECT DISTINCT ON ("pacoteId") tipo FROM "MovimentoPacote" WHERE "sessaoId"=s.id ORDER BY "pacoteId",sequencia DESC) m WHERE tipo IN ('reserva','consumo')) THEN RAISE EXCEPTION 'Sessao ja coberta por pacote'; END IF;
 SELECT (s.inicio AT TIME ZONE "fusoHorario")::date INTO dia FROM "Clinica" WHERE id=o."clinicaId";
 IF EXISTS(SELECT 1 FROM "ContratoMensalidade" m LEFT JOIN "EncerramentoMensalidade" f ON f."contratoId"=m.id
  WHERE m."clinicaId"=o."clinicaId" AND m."pacienteId"=s."pacienteId" AND m."servicoId"=s."servicoId" AND m."profissionalId"=s."profissionalId"
  AND m."iniciaEm"<=dia AND (LEAST(m."terminaEm",f."encerraEm") IS NULL OR LEAST(m."terminaEm",f."encerraEm")>=dia)) THEN RAISE EXCEPTION 'Sessao possui cobertura mensal'; END IF;
END $$;
CREATE FUNCTION conferir_origem_avulsa() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.tipo='avulsa' THEN
  PERFORM validar_origem_avulsa(NEW);
  IF TG_WHEN='AFTER' AND NOT EXISTS(SELECT 1 FROM "EventoFinanceiro" e WHERE e.recurso='origem_sessao' AND e."registroId"=NEW."sessaoId" AND e."correlacaoId"=NEW."chavePedido" AND e."clinicaId"=NEW."clinicaId" AND e."atorId"=NEW."autorId" AND e.acao='aplicar' AND e.xmin::text=(txid_current()%4294967296)::text) THEN RAISE EXCEPTION 'Origem avulsa exige auditoria na mesma transacao'; END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER "OrigemFaturamentoSessao_avulsa" BEFORE INSERT ON "OrigemFaturamentoSessao" FOR EACH ROW EXECUTE FUNCTION conferir_origem_avulsa();
CREATE CONSTRAINT TRIGGER "OrigemFaturamentoSessao_avulsa_final" AFTER INSERT ON "OrigemFaturamentoSessao" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION conferir_origem_avulsa();
CREATE FUNCTION bloquear_uso_origem_avulsa() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('recebiveis:'||NEW."clinicaId"::text,0));
 IF TG_TABLE_NAME='CancelamentoCobranca' THEN
  IF EXISTS(SELECT 1 FROM "OrigemFaturamentoSessao" WHERE tipo='avulsa' AND "cobrancaId"=NEW."cobrancaId") THEN RAISE EXCEPTION 'Cobranca avulsa vinculada exige compensacao'; END IF;
 ELSIF TG_TABLE_NAME='Pacote' THEN
  IF EXISTS(SELECT 1 FROM "OrigemFaturamentoSessao" WHERE tipo='avulsa' AND "itemCobrancaId"=NEW."itemCobrancaId") THEN RAISE EXCEPTION 'Item ja vinculado a origem avulsa'; END IF;
 ELSIF NEW.tipo IN ('reserva','consumo') THEN
  IF EXISTS(SELECT 1 FROM "OrigemFaturamentoSessao" WHERE tipo='avulsa' AND "sessaoId"=NEW."sessaoId") THEN RAISE EXCEPTION 'Sessao possui origem avulsa'; END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER "CancelamentoCobranca_origem_avulsa" BEFORE INSERT ON "CancelamentoCobranca" FOR EACH ROW EXECUTE FUNCTION bloquear_uso_origem_avulsa();
CREATE TRIGGER "Pacote_origem_avulsa_sessao" BEFORE INSERT ON "Pacote" FOR EACH ROW EXECUTE FUNCTION bloquear_uso_origem_avulsa();
CREATE TRIGGER "MovimentoPacote_origem_avulsa" BEFORE INSERT ON "MovimentoPacote" FOR EACH ROW EXECUTE FUNCTION bloquear_uso_origem_avulsa();
CREATE FUNCTION bloquear_reversao_avulsa_sem_compensacao() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF EXISTS(SELECT 1 FROM "OrigemFaturamentoSessao" WHERE "sessaoId"=OLD.id AND tipo='avulsa') THEN
  IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Origem avulsa exige compensacao antes de excluir sessao'; END IF;
  IF (NEW.status,NEW.versao,NEW."pacienteId",NEW."profissionalId",NEW."servicoId",NEW.inicio,NEW.fim,NEW."clinicaId") IS DISTINCT FROM
   (OLD.status,OLD.versao,OLD."pacienteId",OLD."profissionalId",OLD."servicoId",OLD.inicio,OLD.fim,OLD."clinicaId") THEN RAISE EXCEPTION 'Origem avulsa exige compensacao antes de corrigir sessao'; END IF;
 END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER "Sessao_avulsa_compensacao" BEFORE UPDATE OR DELETE ON "Sessao" FOR EACH ROW EXECUTE FUNCTION bloquear_reversao_avulsa_sem_compensacao();
COMMIT;
