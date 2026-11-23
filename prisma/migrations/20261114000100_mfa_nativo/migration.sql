-- MFA nativo: estado cifrado, provas transitórias e auditoria imutável.
-- Usuario.id é global. FKs individuais não provam correspondência de tenant:
-- todas as operações também exigem Usuario.clinicaId = registro.clinicaId,
-- com locks de Usuario/Clinica na mesma transação. Não mover usuário de tenant
-- sem revogar provas, sessões e MFA antigo e incrementar versaoCredenciais.
CREATE TABLE "MfaNativo" (
  "clinicaId" uuid NOT NULL REFERENCES "Clinica"(id) ON DELETE RESTRICT,
  "usuarioId" uuid NOT NULL REFERENCES "Usuario"(id) ON DELETE RESTRICT,
  "inicioJanela" bigint NOT NULL CHECK ("inicioJanela" >= 0),
  tentativas integer NOT NULL CHECK (tentativas BETWEEN 1 AND 1000000),
  estado jsonb,
  PRIMARY KEY ("clinicaId", "usuarioId")
);

CREATE TABLE "MfaProva" (
  hash varchar(64) PRIMARY KEY CHECK (hash ~ '^[0-9a-f]{64}$'),
  "clinicaId" uuid NOT NULL REFERENCES "Clinica"(id) ON DELETE RESTRICT,
  "usuarioId" uuid NOT NULL REFERENCES "Usuario"(id) ON DELETE RESTRICT,
  finalidade text NOT NULL CHECK (finalidade IN ('senha', 'reauth')),
  "versaoCredenciais" integer NOT NULL CHECK ("versaoCredenciais" >= 1),
  "emitidaEm" timestamptz NOT NULL,
  "expiraEm" timestamptz NOT NULL,
  "consumidaEm" timestamptz,
  "revogadaEm" timestamptz,
  "sessaoReauthId" uuid REFERENCES "SessaoAutenticacao"(id) ON DELETE RESTRICT,
  CHECK ("expiraEm" > "emitidaEm" AND "expiraEm" <= "emitidaEm" + interval '5 minutes'),
  CHECK ((finalidade = 'reauth' AND "sessaoReauthId" IS NOT NULL)
      OR (finalidade = 'senha' AND "sessaoReauthId" IS NULL)),
  CHECK ("consumidaEm" IS NULL OR "consumidaEm" >= "emitidaEm"),
  CHECK ("revogadaEm" IS NULL OR "revogadaEm" >= "emitidaEm")
);
CREATE INDEX "MfaProva_usuario_finalidade_idx" ON "MfaProva" ("usuarioId", finalidade);
CREATE INDEX "MfaProva_expiraEm_idx" ON "MfaProva" ("expiraEm");
-- Somente serviço de autenticação escreve provas; não dar INSERT a papéis de clientes.
-- Nunca persistir comprovante bruto, senha, códigos TOTP ou recuperação em claro.
-- Revogar via revogadaEm; rotação de senha/perfil deve incrementar Usuario.versaoCredenciais
-- sob lock de Usuario. Lock e validação de sessão reauth também exigidos no protocolo.

-- O banco também confere a correspondência de tenant, além do protocolo do backend.
CREATE FUNCTION conferir_contexto_mfa() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM "Usuario" WHERE id=NEW."usuarioId" AND "clinicaId"=NEW."clinicaId")
 THEN RAISE EXCEPTION 'Contexto MFA divergente' USING ERRCODE='23514'; END IF;
 IF TG_TABLE_NAME='MfaProva' THEN
  IF NEW."sessaoReauthId" IS NOT NULL AND NOT EXISTS(SELECT 1 FROM "SessaoAutenticacao" WHERE id=NEW."sessaoReauthId" AND "usuarioId"=NEW."usuarioId")
  THEN RAISE EXCEPTION 'Sessao de reauth divergente' USING ERRCODE='23514'; END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER "MfaNativo_contexto" BEFORE INSERT OR UPDATE ON "MfaNativo" FOR EACH ROW EXECUTE FUNCTION conferir_contexto_mfa();
CREATE TRIGGER "MfaProva_contexto" BEFORE INSERT OR UPDATE ON "MfaProva" FOR EACH ROW EXECUTE FUNCTION conferir_contexto_mfa();
CREATE TABLE "EventoMfa" (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), "clinicaId" uuid NOT NULL REFERENCES "Clinica"(id),
 "usuarioId" uuid NOT NULL REFERENCES "Usuario"(id), acao text NOT NULL CHECK(acao IN ('tentativa','cadastro','ativacao','fator','recuperacao')),
 "criadoEm" timestamptz(3) NOT NULL DEFAULT clock_timestamp()
);
CREATE FUNCTION auditar_estado_mfa() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE acao_atual text='tentativa';
BEGIN
 IF TG_OP='UPDATE' AND NEW.estado IS DISTINCT FROM OLD.estado THEN
  IF COALESCE((NEW.estado->>'ativo')::boolean,false) AND NOT COALESCE((OLD.estado->>'ativo')::boolean,false) THEN acao_atual='ativacao';
  ELSIF COALESCE((NEW.estado->>'ativo')::boolean,false) THEN
   acao_atual=CASE WHEN NEW.estado->'recuperacaoHashes' IS DISTINCT FROM OLD.estado->'recuperacaoHashes' THEN 'recuperacao' ELSE 'fator' END;
  ELSE acao_atual='cadastro'; END IF;
 END IF;
 INSERT INTO "EventoMfa"("clinicaId","usuarioId",acao) VALUES(NEW."clinicaId",NEW."usuarioId",acao_atual);
 RETURN NEW;
END $$;
CREATE TRIGGER "MfaNativo_auditoria" AFTER INSERT OR UPDATE ON "MfaNativo" FOR EACH ROW EXECUTE FUNCTION auditar_estado_mfa();
CREATE TRIGGER "EventoMfa_imutavel" BEFORE UPDATE OR DELETE OR TRUNCATE ON "EventoMfa" FOR EACH STATEMENT EXECUTE FUNCTION impedir_mutacao_trilha();
REVOKE ALL ON "MfaNativo","MfaProva","EventoMfa" FROM PUBLIC;
