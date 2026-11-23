BEGIN;
-- Ordem estável durante instalação/backfill; não disputar gravações de agenda e razão.
LOCK TABLE "Sessao", "MovimentoPacote", "OutboxSessao" IN SHARE ROW EXCLUSIVE MODE;
CREATE TABLE "OrigemFaturamentoSessao" (
 "sessaoId" uuid PRIMARY KEY REFERENCES "Sessao"(id) ON DELETE RESTRICT,
 "clinicaId" uuid NOT NULL REFERENCES "Clinica"(id) ON DELETE RESTRICT,
 tipo varchar(16) NOT NULL CHECK(tipo='pacote'),
 "pacoteId" uuid NOT NULL REFERENCES "Pacote"(id) ON DELETE RESTRICT,
 "consumoId" uuid NOT NULL UNIQUE REFERENCES "MovimentoPacote"(id) ON DELETE RESTRICT,
 "eventoId" uuid NOT NULL UNIQUE REFERENCES "OutboxSessao"(id) ON DELETE RESTRICT,
 "versaoSessao" integer NOT NULL CHECK("versaoSessao">1),
 "criadoEm" timestamptz(6) NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX "OrigemFaturamentoSessao_clinica_idx" ON "OrigemFaturamentoSessao"("clinicaId","sessaoId");
-- Histórico já devolvido também conserva a origem. Divergência impede migração, sem escolher
-- silenciosamente um dentre vários consumos candidatos.
INSERT INTO "OrigemFaturamentoSessao" ("sessaoId","clinicaId",tipo,"pacoteId","consumoId","eventoId","versaoSessao")
 SELECT s.id,s."clinicaId",'pacote',p.id,m.id,e.id,e."versaoSessao"
 FROM "MovimentoPacote" m
 JOIN "Pacote" p ON p.id=m."pacoteId" AND p."clinicaId"=m."clinicaId"
 JOIN "Sessao" s ON s.id=m."sessaoId" AND s."clinicaId"=p."clinicaId" AND s."pacienteId"=p."pacienteId" AND s."servicoId"=p."servicoId" AND s."profissionalId"=p."profissionalId"
 JOIN "OutboxSessao" e ON e."sessaoId"=s.id AND e."clinicaId"=s."clinicaId" AND e.tipo='sessao_concluida' AND e."chaveNegocio"='conclusao:'||s.id::text
 WHERE m.tipo='consumo';

CREATE FUNCTION proteger_origem_faturamento_sessao() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE s "Sessao"; m "MovimentoPacote"; e "OutboxSessao"; p "Pacote";
BEGIN
 IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'Origem de faturamento imutavel'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('recebiveis:'||NEW."clinicaId"::text,0));
 SELECT * INTO s FROM "Sessao" WHERE id=NEW."sessaoId" FOR SHARE;
 SELECT * INTO m FROM "MovimentoPacote" WHERE id=NEW."consumoId";
 SELECT * INTO e FROM "OutboxSessao" WHERE id=NEW."eventoId";
 SELECT * INTO p FROM "Pacote" WHERE id=NEW."pacoteId";
 IF s.id IS NULL OR m.id IS NULL OR e.id IS NULL OR p.id IS NULL
 OR NEW.tipo<>'pacote' OR s."clinicaId"<>NEW."clinicaId" OR m."clinicaId"<>NEW."clinicaId" OR e."clinicaId"<>NEW."clinicaId" OR p."clinicaId"<>NEW."clinicaId"
 OR s."pacienteId"<>p."pacienteId" OR s."profissionalId"<>p."profissionalId" OR s."servicoId"<>p."servicoId"
 OR m."sessaoId" IS DISTINCT FROM s.id OR m."pacoteId"<>p.id OR m.tipo<>'consumo'
 OR e."sessaoId"<>s.id OR e.tipo<>'sessao_concluida' OR e."chaveNegocio"<>'conclusao:'||s.id::text
 OR e."versaoSessao"<>NEW."versaoSessao" OR s.versao<>NEW."versaoSessao" OR s.status<>'compareceu'
 OR EXISTS(SELECT 1 FROM "MovimentoPacote" n WHERE n."pacoteId"=p.id AND n."sessaoId"=s.id AND n.sequencia>m.sequencia)
 THEN RAISE EXCEPTION 'Origem diverge do consumo ou da conclusao'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER "OrigemFaturamentoSessao_preservar" BEFORE INSERT OR UPDATE OR DELETE ON "OrigemFaturamentoSessao" FOR EACH ROW EXECUTE FUNCTION proteger_origem_faturamento_sessao();

CREATE FUNCTION vincular_origem_pacote_sessao(sid uuid,cid uuid) RETURNS void LANGUAGE plpgsql AS $$
DECLARE m "MovimentoPacote"; e "OutboxSessao"; origem "OrigemFaturamentoSessao";
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('recebiveis:'||cid::text,0));
 SELECT * INTO e FROM "OutboxSessao" WHERE "sessaoId"=sid AND "clinicaId"=cid AND tipo='sessao_concluida' AND "chaveNegocio"='conclusao:'||sid::text;
 IF NOT FOUND THEN RETURN; END IF;
 SELECT m0.* INTO m FROM "MovimentoPacote" m0 WHERE m0."sessaoId"=sid AND m0."clinicaId"=cid AND m0.tipo='consumo'
 AND NOT EXISTS(SELECT 1 FROM "MovimentoPacote" n WHERE n."pacoteId"=m0."pacoteId" AND n."sessaoId"=sid AND n.sequencia>m0.sequencia);
 IF NOT FOUND THEN RETURN; END IF;
 SELECT * INTO origem FROM "OrigemFaturamentoSessao" WHERE "sessaoId"=sid;
 IF FOUND THEN
  IF origem."clinicaId"<>cid OR origem.tipo<>'pacote' OR origem."pacoteId"<>m."pacoteId" OR origem."consumoId"<>m.id OR origem."eventoId"<>e.id THEN
   RAISE EXCEPTION 'Sessao ja possui outra origem de faturamento';
  END IF;
  RETURN;
 END IF;
 INSERT INTO "OrigemFaturamentoSessao" ("sessaoId","clinicaId",tipo,"pacoteId","consumoId","eventoId","versaoSessao")
 VALUES(sid,cid,'pacote',m."pacoteId",m.id,e.id,e."versaoSessao");
END $$;
CREATE FUNCTION vincular_origem_pacote_trigger() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 PERFORM vincular_origem_pacote_sessao(NEW."sessaoId",NEW."clinicaId");
 RETURN NEW;
END $$;
CREATE TRIGGER "OutboxSessao_origem_pacote" AFTER INSERT ON "OutboxSessao" FOR EACH ROW WHEN (NEW.tipo='sessao_concluida') EXECUTE FUNCTION vincular_origem_pacote_trigger();
CREATE TRIGGER "MovimentoPacote_origem_consumo" AFTER INSERT ON "MovimentoPacote" FOR EACH ROW WHEN (NEW.tipo='consumo') EXECUTE FUNCTION vincular_origem_pacote_trigger();
REVOKE ALL ON "OrigemFaturamentoSessao" FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION vincular_origem_pacote_sessao(uuid,uuid) FROM PUBLIC;
COMMIT;
