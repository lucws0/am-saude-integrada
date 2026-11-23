ALTER TABLE "MovimentoPacote" ADD COLUMN "sessaoId" uuid REFERENCES "Sessao"(id) ON DELETE RESTRICT;
ALTER TABLE "MovimentoPacote" DROP CONSTRAINT "MovimentoPacote_tipo_check";
ALTER TABLE "MovimentoPacote" DROP CONSTRAINT "MovimentoPacote_pacoteId_tipo_key";
ALTER TABLE "MovimentoPacote" ADD CHECK(tipo IN ('credito','cancelamento','reserva','consumo','liberacao'));
ALTER TABLE "MovimentoPacote" ADD CHECK((tipo IN ('credito','cancelamento'))=("sessaoId" IS NULL));
CREATE UNIQUE INDEX "MovimentoPacote_credito_cancelamento_idx" ON "MovimentoPacote"("pacoteId",tipo) WHERE tipo IN ('credito','cancelamento');
CREATE INDEX "MovimentoPacote_sessao_idx" ON "MovimentoPacote"("sessaoId","pacoteId",sequencia);
CREATE OR REPLACE FUNCTION proteger_credito_pacote() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE p "Pacote"; c "Cobranca"; s "Sessao"; recebido bigint; ultima integer; anterior text; ocupadas integer; dia date;
BEGIN
 IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'Movimento de pacote imutavel'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('recebiveis:'||NEW."clinicaId"::text,0));
 SELECT * INTO p FROM "Pacote" WHERE id=NEW."pacoteId";
 IF NOT FOUND OR p."clinicaId"<>NEW."clinicaId" OR NOT EXISTS(SELECT 1 FROM "Usuario" WHERE id=NEW."autorId" AND "clinicaId"=NEW."clinicaId") THEN RAISE EXCEPTION 'Movimento fora do escopo'; END IF;
 SELECT COALESCE(max(sequencia),0) INTO ultima FROM "MovimentoPacote" WHERE "pacoteId"=p.id;
 IF NEW.sequencia<>ultima+1 OR EXISTS(SELECT 1 FROM "MovimentoPacote" WHERE "pacoteId"=p.id AND tipo='cancelamento') THEN RAISE EXCEPTION 'Sequencia ou estado invalido'; END IF;
 IF NEW.tipo='credito' THEN
  IF ultima<>0 THEN RAISE EXCEPTION 'Credito ja concedido'; END IF;
  SELECT c0.* INTO c FROM "Cobranca" c0 JOIN "ItemCobranca" i ON i."cobrancaId"=c0.id WHERE i.id=p."itemCobrancaId";
  SELECT COALESCE(sum(a."valorCentavos"),0) INTO recebido FROM "AlocacaoPagamento" a WHERE a."cobrancaId"=c.id AND NOT EXISTS(SELECT 1 FROM "EstornoPagamento" e WHERE e."pagamentoId"=a."pagamentoId");
  IF recebido<>c."liquidoCentavos" OR EXISTS(SELECT 1 FROM "CancelamentoCobranca" WHERE "cobrancaId"=c.id) THEN RAISE EXCEPTION 'Credito exige quitacao integral'; END IF;
  RETURN NEW;
 END IF;
 IF NOT EXISTS(SELECT 1 FROM "MovimentoPacote" WHERE "pacoteId"=p.id AND tipo='credito') THEN RAISE EXCEPTION 'Pacote sem credito'; END IF;
 SELECT count(*) INTO ocupadas FROM (SELECT DISTINCT ON ("sessaoId") tipo FROM "MovimentoPacote" WHERE "pacoteId"=p.id AND "sessaoId" IS NOT NULL ORDER BY "sessaoId",sequencia DESC) m WHERE tipo IN ('reserva','consumo');
 IF NEW.tipo='cancelamento' THEN
  IF ocupadas>0 OR EXISTS(SELECT 1 FROM "MovimentoPacote" WHERE "pacoteId"=p.id AND tipo='consumo') THEN RAISE EXCEPTION 'Cancelamento exige ausencia de reserva e historico de uso'; END IF;
  RETURN NEW;
 END IF;
 SELECT * INTO s FROM "Sessao" WHERE id=NEW."sessaoId" FOR SHARE;
 IF NOT FOUND OR s."clinicaId"<>p."clinicaId" OR s."pacienteId"<>p."pacienteId" OR s."servicoId"<>p."servicoId" OR s."profissionalId"<>p."profissionalId" THEN RAISE EXCEPTION 'Sessao fora do contrato'; END IF;
 SELECT tipo INTO anterior FROM "MovimentoPacote" WHERE "pacoteId"=p.id AND "sessaoId"=s.id ORDER BY sequencia DESC LIMIT 1;
 IF NEW.tipo='reserva' THEN
  SELECT (s.inicio AT TIME ZONE "fusoHorario")::date INTO dia FROM "Clinica" WHERE id=p."clinicaId";
  IF dia<p."iniciaEm" OR dia>p."validadeAte" OR s.status NOT IN ('agendado','confirmado') OR ocupadas>=p.quantidade THEN RAISE EXCEPTION 'Sessao inelegivel ou saldo insuficiente'; END IF;
  IF EXISTS(SELECT 1 FROM (SELECT DISTINCT ON ("pacoteId") tipo FROM "MovimentoPacote" WHERE "sessaoId"=s.id ORDER BY "pacoteId",sequencia DESC) m WHERE tipo IN ('reserva','consumo')) THEN RAISE EXCEPTION 'Sessao ja coberta'; END IF;
 ELSIF NEW.tipo='consumo' THEN
  IF anterior IS DISTINCT FROM 'reserva' OR s.status<>'compareceu' THEN RAISE EXCEPTION 'Consumo exige reserva e comparecimento'; END IF;
 ELSIF NEW.tipo='liberacao' THEN
  IF anterior IS DISTINCT FROM 'reserva' THEN RAISE EXCEPTION 'Liberacao exige reserva ativa'; END IF;
 END IF;
 RETURN NEW;
END $$;
