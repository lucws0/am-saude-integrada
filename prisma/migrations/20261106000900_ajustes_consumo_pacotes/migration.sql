CREATE FUNCTION admin_ajuste_pacote(uid uuid,cid uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
 SELECT EXISTS(SELECT 1 FROM "Usuario" u JOIN "UsuarioPerfil" up ON up."usuarioId"=u.id JOIN "Perfil" p ON p.id=up."perfilId" JOIN "Clinica" c ON c.id=u."clinicaId" WHERE u.id=uid AND u."clinicaId"=cid AND u.ativo AND u."desativadoEm" IS NULL AND c.ativa AND p.codigo='admin');
$$;
CREATE TABLE "AjustePacote" (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 "clinicaId" uuid NOT NULL REFERENCES "Clinica"(id) ON DELETE RESTRICT,
 "consumoId" uuid NOT NULL UNIQUE REFERENCES "MovimentoPacote"(id) ON DELETE RESTRICT,
 "autorizadorId" uuid NOT NULL REFERENCES "Usuario"(id) ON DELETE RESTRICT,
 "chavePedido" uuid NOT NULL,
 "pedidoHash" char(64) NOT NULL CHECK("pedidoHash" ~ '^[a-f0-9]{64}$'),
 "versaoSessao" integer NOT NULL CHECK("versaoSessao">1),
 destino varchar(12) NOT NULL CHECK(destino IN ('faltou','cancelado')),
 motivo varchar(32) NOT NULL CHECK(motivo IN ('erro_registro','cancelamento_justificado')),
 "criadoEm" timestamptz(3) NOT NULL DEFAULT clock_timestamp(),
 UNIQUE("clinicaId","autorizadorId","chavePedido")
);
CREATE FUNCTION proteger_aprovacao_pacote() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE m "MovimentoPacote"; s "Sessao";
BEGIN
 IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'Aprovacao imutavel'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('recebiveis:'||NEW."clinicaId"::text,0));
 IF NOT admin_ajuste_pacote(NEW."autorizadorId",NEW."clinicaId") THEN RAISE EXCEPTION 'Aprovacao restrita ao admin'; END IF;
 SELECT * INTO m FROM "MovimentoPacote" WHERE id=NEW."consumoId";
 IF NOT FOUND OR m.tipo<>'consumo' OR m."clinicaId"<>NEW."clinicaId" THEN RAISE EXCEPTION 'Consumo invalido'; END IF;
 SELECT * INTO s FROM "Sessao" WHERE id=m."sessaoId" FOR SHARE;
 IF s.status<>'compareceu' OR s.versao<>NEW."versaoSessao" OR EXISTS(SELECT 1 FROM "MovimentoPacote" WHERE "pacoteId"=m."pacoteId" AND "sessaoId"=m."sessaoId" AND sequencia>m.sequencia) THEN RAISE EXCEPTION 'Consumo ou sessao alterados'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER "AjustePacote_preservar" BEFORE INSERT OR UPDATE OR DELETE ON "AjustePacote" FOR EACH ROW EXECUTE FUNCTION proteger_aprovacao_pacote();
ALTER TABLE "MovimentoPacote" ADD COLUMN "ajusteId" uuid UNIQUE REFERENCES "AjustePacote"(id) ON DELETE RESTRICT;
ALTER TABLE "MovimentoPacote" DROP CONSTRAINT "MovimentoPacote_tipo_check";
ALTER TABLE "MovimentoPacote" ADD CONSTRAINT "MovimentoPacote_tipo_check" CHECK(tipo IN ('credito','cancelamento','reserva','consumo','liberacao','devolucao'));
ALTER TABLE "MovimentoPacote" ADD CHECK((tipo='devolucao')=("ajusteId" IS NOT NULL));
CREATE OR REPLACE FUNCTION proteger_credito_pacote() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE p "Pacote"; c "Cobranca"; s "Sessao"; recebido bigint; ultima integer; anterior text; ocupadas integer; dia date; ajuste "AjustePacote"; consumo uuid;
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
 ELSIF NEW.tipo='devolucao' THEN
  SELECT * INTO ajuste FROM "AjustePacote" WHERE id=NEW."ajusteId";
  SELECT id INTO consumo FROM "MovimentoPacote" WHERE "pacoteId"=p.id AND "sessaoId"=s.id ORDER BY sequencia DESC LIMIT 1;
  IF NOT FOUND OR ajuste.id IS NULL OR anterior IS DISTINCT FROM 'consumo' OR ajuste."consumoId"<>consumo OR ajuste."clinicaId"<>NEW."clinicaId" OR ajuste.destino<>s.status OR ajuste."versaoSessao"+1<>s.versao OR NOT admin_ajuste_pacote(ajuste."autorizadorId",NEW."clinicaId") OR NOT admin_ajuste_pacote(NEW."autorId",NEW."clinicaId") THEN RAISE EXCEPTION 'Devolucao exige ajuste valido e correcao aprovada'; END IF;
 ELSIF NEW.tipo='liberacao' THEN
  IF anterior IS DISTINCT FROM 'reserva' THEN RAISE EXCEPTION 'Liberacao exige reserva ativa'; END IF;
 END IF;
 RETURN NEW;
END $$;

REVOKE ALL ON "AjustePacote" FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION admin_ajuste_pacote(uuid,uuid) FROM PUBLIC;
