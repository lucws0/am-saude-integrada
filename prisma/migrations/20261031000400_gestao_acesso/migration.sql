ALTER TABLE "Usuario" ADD COLUMN "desativadoEm" timestamptz(6);
ALTER TABLE "Usuario" ADD CONSTRAINT "Usuario_desativado_inativo" CHECK ("desativadoEm" IS NULL OR NOT ativo);
CREATE TYPE "FinalidadeTokenAcesso" AS ENUM ('convite', 'recuperacao');
CREATE TABLE "TokenAcesso" (
 id uuid NOT NULL DEFAULT gen_random_uuid(),
 "usuarioId" uuid NOT NULL,
 hash varchar(64) NOT NULL CHECK (hash ~ '^[a-f0-9]{64}$'),
 finalidade "FinalidadeTokenAcesso" NOT NULL,
 "versaoCredenciais" integer NOT NULL CHECK ("versaoCredenciais" > 0),
 "emitidoEm" timestamptz(6) NOT NULL,
 "expiraEm" timestamptz(6) NOT NULL,
 "utilizadoEm" timestamptz(6),
 "invalidadoEm" timestamptz(6),
 CONSTRAINT "TokenAcesso_pkey" PRIMARY KEY (id),
 CONSTRAINT "TokenAcesso_usuarioId_fkey" FOREIGN KEY ("usuarioId") REFERENCES "Usuario"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
 CONSTRAINT "TokenAcesso_prazo" CHECK ("expiraEm" > "emitidoEm"),
 CONSTRAINT "TokenAcesso_uso_exclusivo" CHECK ("utilizadoEm" IS NULL OR "invalidadoEm" IS NULL)
);
CREATE UNIQUE INDEX "TokenAcesso_hash_key" ON "TokenAcesso" (hash);
CREATE INDEX "TokenAcesso_usuarioId_finalidade_idx" ON "TokenAcesso" ("usuarioId", finalidade);
CREATE INDEX "TokenAcesso_expiraEm_idx" ON "TokenAcesso" ("expiraEm");

CREATE OR REPLACE FUNCTION revogar_sessoes_credenciais() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW."senhaHash" IS DISTINCT FROM OLD."senhaHash" OR NEW.ativo IS DISTINCT FROM OLD.ativo OR NEW."desativadoEm" IS DISTINCT FROM OLD."desativadoEm" THEN
  NEW."versaoCredenciais" := OLD."versaoCredenciais" + 1;
  UPDATE "SessaoAutenticacao" SET "revogadaEm" = clock_timestamp() WHERE "usuarioId" = OLD.id AND "revogadaEm" IS NULL;
 END IF;
 RETURN NEW;
END;
$$;
DROP TRIGGER usuario_revoga_sessoes ON "Usuario";
CREATE TRIGGER usuario_revoga_sessoes BEFORE UPDATE OF "senhaHash", ativo, "desativadoEm" ON "Usuario" FOR EACH ROW EXECUTE FUNCTION revogar_sessoes_credenciais();
CREATE FUNCTION invalidar_tokens_credenciais() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 UPDATE "TokenAcesso" SET "invalidadoEm" = clock_timestamp()
  WHERE "usuarioId" = NEW.id AND "utilizadoEm" IS NULL AND "invalidadoEm" IS NULL;
 RETURN NULL;
END;
$$;
CREATE TRIGGER usuario_invalida_tokens AFTER UPDATE ON "Usuario" FOR EACH ROW
 WHEN (OLD."versaoCredenciais" IS DISTINCT FROM NEW."versaoCredenciais") EXECUTE FUNCTION invalidar_tokens_credenciais();
