-- Fragmento para revisão/integração pelo main. NÃO executado.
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
