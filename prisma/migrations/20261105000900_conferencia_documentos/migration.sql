CREATE TABLE "PreviaDocumento" (
 id uuid PRIMARY KEY,
 "clinicaId" uuid NOT NULL REFERENCES "Clinica"(id) ON DELETE RESTRICT,
 "autorId" uuid NOT NULL REFERENCES "Usuario"(id) ON DELETE RESTRICT,
 recurso varchar(32) NOT NULL CHECK(recurso IN ('registroPsicologico','fisioterapia')),
 "registroId" uuid NOT NULL,
 modelo varchar(16) NOT NULL CHECK(modelo IN ('declaracao','atestado','relatorio')),
 "serieId" uuid NOT NULL,
 versao integer NOT NULL CHECK(versao>0),
 "anteriorId" uuid UNIQUE REFERENCES "PreviaDocumento"(id) ON DELETE RESTRICT,
 "snapshotCifrado" jsonb NOT NULL,
 "hashPdf" varchar(64) NOT NULL CHECK("hashPdf" ~ '^[a-f0-9]{64}$'),
 "hashObjeto" varchar(64) NOT NULL CHECK("hashObjeto" ~ '^[a-f0-9]{64}$'),
 estado varchar(16) NOT NULL CHECK(estado IN ('preparando','pronta','conferida')),
 "criadoEm" timestamptz(3) NOT NULL,
 "expiraEm" timestamptz(3) NOT NULL,
 "baixadaEm" timestamptz(3),
 "conferidaEm" timestamptz(3),
 UNIQUE("serieId",versao),
 CHECK("expiraEm">"criadoEm" AND "expiraEm"<="criadoEm"+interval '15 minutes'),
 CHECK((estado='conferida')=("conferidaEm" IS NOT NULL)),
 CHECK("conferidaEm" IS NULL OR "baixadaEm" IS NOT NULL)
);
CREATE INDEX "PreviaDocumento_autor_idx" ON "PreviaDocumento"("clinicaId","autorId","registroId","criadoEm",id);
CREATE FUNCTION validar_previa_documento() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE pai "PreviaDocumento"; origem jsonb;
BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Previa sujeita a guarda'; END IF;
 IF TG_OP='UPDATE' THEN
  IF (to_jsonb(NEW)-ARRAY['estado','baixadaEm','conferidaEm']) IS DISTINCT FROM (to_jsonb(OLD)-ARRAY['estado','baixadaEm','conferidaEm']) OR OLD.estado='conferida' OR
   NOT ((OLD.estado='preparando' AND NEW.estado='pronta' AND NEW."baixadaEm" IS NULL AND NEW."conferidaEm" IS NULL) OR
        (OLD.estado='pronta' AND NEW.estado='pronta' AND OLD."baixadaEm" IS NULL AND NEW."baixadaEm" IS NOT NULL AND NEW."conferidaEm" IS NULL) OR
        (OLD.estado='pronta' AND NEW.estado='conferida' AND OLD."baixadaEm" IS NOT NULL AND NEW."baixadaEm"=OLD."baixadaEm" AND NEW."conferidaEm" IS NOT NULL))
  THEN RAISE EXCEPTION 'Previa imutavel ou transicao invalida'; END IF;
  RETURN NEW;
 END IF;
 IF NEW.estado<>'preparando' OR NEW."baixadaEm" IS NOT NULL OR NEW."conferidaEm" IS NOT NULL THEN RAISE EXCEPTION 'Estado inicial invalido'; END IF;
 IF jsonb_typeof(NEW."snapshotCifrado")<>'object' OR (SELECT count(*) FROM jsonb_object_keys(NEW."snapshotCifrado"))<>6 OR
    NOT (NEW."snapshotCifrado" ?& ARRAY['v','alg','keyId','nonce','tag','cifra']) OR NEW."snapshotCifrado"->>'alg' IS DISTINCT FROM 'A256GCM' OR NEW."snapshotCifrado"->>'v' IS DISTINCT FROM '1' OR
    NOT EXISTS(SELECT 1 FROM "NonceClinico" n WHERE n."keyId"=NEW."snapshotCifrado"->>'keyId' AND n.nonce=NEW."snapshotCifrado"->>'nonce')
 THEN RAISE EXCEPTION 'Snapshot cifrado invalido'; END IF;
 IF NOT EXISTS(SELECT 1 FROM "Usuario" u WHERE u.id=NEW."autorId" AND u."clinicaId"=NEW."clinicaId") THEN RAISE EXCEPTION 'Autor invalido'; END IF;
 IF NEW.recurso='fisioterapia' THEN SELECT to_jsonb(r) INTO origem FROM "RegistroFisioterapia" r WHERE r.id=NEW."registroId";
 ELSE SELECT to_jsonb(r) INTO origem FROM "RegistroPsicologico" r WHERE r.id=NEW."registroId"; END IF;
 IF origem IS NULL OR origem->>'clinicaId' IS DISTINCT FROM NEW."clinicaId"::text OR origem->>'autorUsuarioId' IS DISTINCT FROM NEW."autorId"::text OR origem->>'estado' IS DISTINCT FROM 'finalizado' OR origem->>'adendoDeId' IS NOT NULL THEN RAISE EXCEPTION 'Origem clinica invalida'; END IF;
 IF NEW."anteriorId" IS NULL THEN
  IF NEW.versao<>1 OR NEW."serieId"<>NEW.id THEN RAISE EXCEPTION 'Primeira versao invalida'; END IF;
 ELSE
  SELECT * INTO pai FROM "PreviaDocumento" WHERE id=NEW."anteriorId";
  IF NOT FOUND OR (pai."clinicaId",pai."autorId",pai.recurso,pai."registroId",pai.modelo,pai."serieId",pai.versao+1) IS DISTINCT FROM
   (NEW."clinicaId",NEW."autorId",NEW.recurso,NEW."registroId",NEW.modelo,NEW."serieId",NEW.versao) THEN RAISE EXCEPTION 'Versao anterior incompativel'; END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER "PreviaDocumento_validar" BEFORE INSERT OR UPDATE OR DELETE ON "PreviaDocumento" FOR EACH ROW EXECUTE FUNCTION validar_previa_documento();
REVOKE ALL ON "PreviaDocumento" FROM PUBLIC;
