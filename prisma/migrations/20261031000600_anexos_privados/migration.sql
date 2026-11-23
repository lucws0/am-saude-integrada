ALTER TABLE "EventoAuditoria" ADD COLUMN "anexoId" uuid;
CREATE TABLE "AnexoPrivado" (
 id uuid PRIMARY KEY,
 "clinicaId" uuid NOT NULL,
 recurso varchar(32) NOT NULL CHECK (recurso IN ('notaPrivada', 'registroPsicologico', 'fisioterapia')),
 "registroId" uuid NOT NULL,
 "autorId" uuid NOT NULL,
 mime varchar(32) NOT NULL CHECK (mime IN ('application/pdf', 'image/jpeg', 'image/png')),
 tamanho integer NOT NULL CHECK (tamanho BETWEEN 1 AND 10485760),
 "hashObjeto" varchar(64) NOT NULL CHECK ("hashObjeto" ~ '^[a-f0-9]{64}$'),
 estado varchar(16) NOT NULL DEFAULT 'recebendo' CHECK (estado IN ('recebendo', 'quarentena', 'varrendo', 'disponivel', 'rejeitado', 'erro')),
 tentativas integer NOT NULL DEFAULT 0 CHECK (tentativas BETWEEN 0 AND 5),
 "leaseId" uuid,
 "leaseAte" timestamptz(6),
 "proximaTentativa" timestamptz(6) NOT NULL DEFAULT clock_timestamp(),
 "criadoEm" timestamptz(6) NOT NULL DEFAULT clock_timestamp(),
 "atualizadoEm" timestamptz(6) NOT NULL DEFAULT clock_timestamp(),
 CONSTRAINT "AnexoPrivado_lease" CHECK ((estado = 'varrendo' AND "leaseId" IS NOT NULL AND "leaseAte" IS NOT NULL) OR (estado <> 'varrendo' AND "leaseId" IS NULL AND "leaseAte" IS NULL))
);
CREATE INDEX "AnexoPrivado_pai_idx" ON "AnexoPrivado" ("clinicaId", recurso, "registroId");
CREATE INDEX "AnexoPrivado_fila_idx" ON "AnexoPrivado" (estado, "proximaTentativa");
CREATE FUNCTION preservar_identidade_anexo() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF (NEW.id, NEW."clinicaId", NEW.recurso, NEW."registroId", NEW."autorId", NEW.mime, NEW.tamanho, NEW."hashObjeto", NEW."criadoEm") IS DISTINCT FROM (OLD.id, OLD."clinicaId", OLD.recurso, OLD."registroId", OLD."autorId", OLD.mime, OLD.tamanho, OLD."hashObjeto", OLD."criadoEm") THEN
   RAISE EXCEPTION 'Identidade do anexo é imutável' USING ERRCODE = '42501';
 END IF;
 IF NEW.estado IS DISTINCT FROM OLD.estado AND NOT (
   (OLD.estado = 'recebendo' AND NEW.estado = 'quarentena') OR
   (OLD.estado = 'quarentena' AND NEW.estado = 'varrendo') OR
   (OLD.estado = 'varrendo' AND NEW.estado IN ('quarentena', 'disponivel', 'rejeitado', 'erro'))
 ) THEN RAISE EXCEPTION 'Transição de anexo inválida' USING ERRCODE = '42501'; END IF;
 RETURN NEW;
END;
$$;
CREATE TRIGGER anexo_identidade BEFORE UPDATE ON "AnexoPrivado" FOR EACH ROW EXECUTE FUNCTION preservar_identidade_anexo();
REVOKE ALL ON "AnexoPrivado" FROM PUBLIC;
