CREATE TABLE "ModeloDocumentoValidado" (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 "clinicaId" uuid NOT NULL REFERENCES "Clinica"(id) ON DELETE RESTRICT,
 "autorId" uuid NOT NULL REFERENCES "Usuario"(id) ON DELETE RESTRICT,
 recurso varchar(32) NOT NULL CHECK(recurso IN ('registroPsicologico','fisioterapia')),
 modelo varchar(16) NOT NULL CHECK(modelo IN ('declaracao','atestado','relatorio')),
 "versaoModelo" integer NOT NULL CHECK("versaoModelo">0),
 "hashModelo" varchar(64) NOT NULL CHECK("hashModelo" ~ '^[a-f0-9]{64}$'),
 "registroConselho" varchar(60) NOT NULL,
 "validadoEm" timestamptz(3) NOT NULL DEFAULT clock_timestamp(),
 UNIQUE("autorId",recurso,modelo,"hashModelo","registroConselho")
);
CREATE TABLE "DocumentoEmitido" (
 id uuid PRIMARY KEY,
 "previaId" uuid NOT NULL UNIQUE REFERENCES "PreviaDocumento"(id) ON DELETE RESTRICT,
 "validacaoModeloId" uuid NOT NULL REFERENCES "ModeloDocumentoValidado"(id) ON DELETE RESTRICT,
 "clinicaId" uuid NOT NULL REFERENCES "Clinica"(id) ON DELETE RESTRICT,
 "autorId" uuid NOT NULL REFERENCES "Usuario"(id) ON DELETE RESTRICT,
 recurso varchar(32) NOT NULL CHECK(recurso IN ('registroPsicologico','fisioterapia')),
 "registroId" uuid NOT NULL,
 "snapshotCifrado" jsonb NOT NULL,
 "objetoCifrado" text NOT NULL,
 "hashPdf" varchar(64) NOT NULL CHECK("hashPdf" ~ '^[a-f0-9]{64}$'),
 "hashObjeto" varchar(64) NOT NULL CHECK("hashObjeto" ~ '^[a-f0-9]{64}$'),
 estado varchar(16) NOT NULL CHECK(estado IN ('preparando','emitido')),
 "criadoEm" timestamptz(3) NOT NULL,
 "emitidoEm" timestamptz(3),
 CHECK((estado='emitido')=("emitidoEm" IS NOT NULL))
);
CREATE INDEX "DocumentoEmitido_registro_idx" ON "DocumentoEmitido"("clinicaId","autorId","registroId","criadoEm",id);
CREATE FUNCTION validar_documento_emitido() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE previa "PreviaDocumento"; modelo "ModeloDocumentoValidado"; envelope jsonb;
BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Documento sujeito a guarda'; END IF;
 IF TG_OP='UPDATE' THEN
  IF OLD.estado<>'preparando' OR NEW.estado<>'emitido' OR (to_jsonb(NEW)-ARRAY['estado','emitidoEm']) IS DISTINCT FROM (to_jsonb(OLD)-ARRAY['estado','emitidoEm']) THEN RAISE EXCEPTION 'Documento imutavel'; END IF;
  NEW."emitidoEm"=clock_timestamp();RETURN NEW;
 END IF;
 IF NEW.estado<>'preparando' OR NEW."emitidoEm" IS NOT NULL THEN RAISE EXCEPTION 'Estado inicial invalido'; END IF;
 SELECT * INTO previa FROM "PreviaDocumento" WHERE id=NEW."previaId";
 SELECT * INTO modelo FROM "ModeloDocumentoValidado" WHERE id=NEW."validacaoModeloId";
 IF previa.estado IS DISTINCT FROM 'conferida' OR (previa."clinicaId",previa."autorId",previa.recurso,previa."registroId") IS DISTINCT FROM (NEW."clinicaId",NEW."autorId",NEW.recurso,NEW."registroId") OR
  (modelo."clinicaId",modelo."autorId",modelo.recurso,modelo.modelo) IS DISTINCT FROM (NEW."clinicaId",NEW."autorId",NEW.recurso,previa.modelo) THEN RAISE EXCEPTION 'Conferencia ou modelo incompativel'; END IF;
 FOR envelope IN SELECT NEW."snapshotCifrado" UNION ALL SELECT NEW."objetoCifrado"::jsonb LOOP
  IF jsonb_typeof(envelope)<>'object' OR NOT(envelope ?& ARRAY['v','alg','keyId','nonce','tag','cifra']) OR (SELECT count(*) FROM jsonb_object_keys(envelope))<>6 OR envelope->>'alg' IS DISTINCT FROM 'A256GCM' OR envelope->>'v' IS DISTINCT FROM '1' OR NOT EXISTS(SELECT 1 FROM "NonceClinico" n WHERE n."keyId"=envelope->>'keyId' AND n.nonce=envelope->>'nonce') THEN RAISE EXCEPTION 'Envelope de documento invalido'; END IF;
 END LOOP;
 RETURN NEW;
END $$;
CREATE TRIGGER "DocumentoEmitido_validar" BEFORE INSERT OR UPDATE OR DELETE ON "DocumentoEmitido" FOR EACH ROW EXECUTE FUNCTION validar_documento_emitido();
CREATE FUNCTION modelo_documento_imutavel() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'Validacao profissional imutavel'; END $$;
CREATE TRIGGER "ModeloDocumentoValidado_imutavel" BEFORE UPDATE OR DELETE ON "ModeloDocumentoValidado" FOR EACH ROW EXECUTE FUNCTION modelo_documento_imutavel();
REVOKE ALL ON "ModeloDocumentoValidado", "DocumentoEmitido" FROM PUBLIC;
