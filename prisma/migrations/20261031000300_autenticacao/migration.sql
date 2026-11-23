ALTER TABLE "Usuario" ADD COLUMN "versaoCredenciais" integer NOT NULL DEFAULT 1 CHECK ("versaoCredenciais" > 0);
CREATE TABLE "SessaoAutenticacao" (
 id uuid NOT NULL DEFAULT gen_random_uuid(),
 "usuarioId" uuid NOT NULL,
 "versaoCredenciais" integer NOT NULL CHECK ("versaoCredenciais" > 0),
 "emitidaEm" timestamptz(6) NOT NULL,
 "expiraEm" timestamptz(6) NOT NULL,
 "ultimaAtividadeEm" timestamptz(6) NOT NULL,
 "revogadaEm" timestamptz(6),
 CONSTRAINT "SessaoAutenticacao_pkey" PRIMARY KEY (id),
 CONSTRAINT "SessaoAutenticacao_usuarioId_fkey" FOREIGN KEY ("usuarioId") REFERENCES "Usuario"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
 CONSTRAINT "SessaoAutenticacao_prazos" CHECK ("expiraEm" > "emitidaEm" AND "ultimaAtividadeEm" >= "emitidaEm" AND "ultimaAtividadeEm" <= "expiraEm")
);
CREATE INDEX "SessaoAutenticacao_usuarioId_revogadaEm_idx" ON "SessaoAutenticacao" ("usuarioId", "revogadaEm");
CREATE INDEX "SessaoAutenticacao_expiraEm_idx" ON "SessaoAutenticacao" ("expiraEm");
CREATE TABLE "LimiteAutenticacao" (
 "chaveHash" varchar(64) NOT NULL,
 "inicioJanela" timestamptz(6) NOT NULL,
 tentativas integer NOT NULL CHECK (tentativas > 0),
 CONSTRAINT "LimiteAutenticacao_pkey" PRIMARY KEY ("chaveHash")
);
CREATE INDEX "LimiteAutenticacao_inicioJanela_idx" ON "LimiteAutenticacao" ("inicioJanela");

-- A atualização da credencial e a revogação são uma única operação no banco.
CREATE FUNCTION revogar_sessoes_credenciais() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW."senhaHash" IS DISTINCT FROM OLD."senhaHash" OR NEW.ativo IS DISTINCT FROM OLD.ativo THEN
  NEW."versaoCredenciais" := OLD."versaoCredenciais" + 1;
  UPDATE "SessaoAutenticacao" SET "revogadaEm" = clock_timestamp()
   WHERE "usuarioId" = OLD.id AND "revogadaEm" IS NULL;
 END IF;
 RETURN NEW;
END;
$$;
CREATE TRIGGER usuario_revoga_sessoes BEFORE UPDATE OF "senhaHash", ativo ON "Usuario"
 FOR EACH ROW EXECUTE FUNCTION revogar_sessoes_credenciais();

CREATE FUNCTION revogar_sessoes_perfis() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP <> 'INSERT' THEN
  UPDATE "Usuario" SET "versaoCredenciais" = "versaoCredenciais" + 1 WHERE id = OLD."usuarioId";
  UPDATE "SessaoAutenticacao" SET "revogadaEm" = clock_timestamp() WHERE "usuarioId" = OLD."usuarioId" AND "revogadaEm" IS NULL;
 END IF;
 IF TG_OP <> 'DELETE' THEN
  UPDATE "Usuario" SET "versaoCredenciais" = "versaoCredenciais" + 1 WHERE id = NEW."usuarioId";
  UPDATE "SessaoAutenticacao" SET "revogadaEm" = clock_timestamp() WHERE "usuarioId" = NEW."usuarioId" AND "revogadaEm" IS NULL;
 END IF;
 RETURN NULL;
END;
$$;
CREATE TRIGGER perfil_revoga_sessoes AFTER INSERT OR UPDATE OR DELETE ON "UsuarioPerfil"
 FOR EACH ROW EXECUTE FUNCTION revogar_sessoes_perfis();
