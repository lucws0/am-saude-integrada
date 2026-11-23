-- Apenas identificadores e fingerprints; material de chave nunca entra no banco.
CREATE TABLE "ChaveClinica" (
 id varchar(64) PRIMARY KEY CHECK (id ~ '^[a-zA-Z0-9_-]{1,64}$'),
 fingerprint varchar(64) NOT NULL UNIQUE CHECK (fingerprint ~ '^[a-f0-9]{64}$'),
 "criadoEm" timestamptz(6) NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE "NonceClinico" (
 "keyId" varchar(64) NOT NULL REFERENCES "ChaveClinica"(id) ON DELETE RESTRICT,
 nonce varchar(16) NOT NULL CHECK (nonce ~ '^[A-Za-z0-9+/]{16}$'),
 "criadoEm" timestamptz(6) NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY ("keyId", nonce)
);
-- IDs lógicos, sem cascata ou FK para identidade: a trilha deve sobreviver ao
-- ciclo de vida do cadastro. A inserção valida ator/clínica no servidor e no banco.
CREATE TABLE "EventoAuditoria" (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 "clinicaId" uuid NOT NULL,
 "atorId" uuid NOT NULL,
 recurso varchar(32) NOT NULL CHECK (recurso IN ('notaPrivada', 'registroPsicologico', 'fisioterapia')),
 "registroId" uuid NOT NULL,
 acao varchar(16) NOT NULL CHECK (acao IN ('ler', 'listar', 'criar', 'alterar', 'exportar')),
 "correlacaoId" uuid NOT NULL,
 "ocorridoEm" timestamptz(6) NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX "EventoAuditoria_registro_idx" ON "EventoAuditoria" ("clinicaId", recurso, "registroId", "ocorridoEm");
CREATE INDEX "EventoAuditoria_ator_idx" ON "EventoAuditoria" ("atorId", "ocorridoEm");
CREATE FUNCTION impedir_mutacao_trilha() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 RAISE EXCEPTION 'Trilha protegida: alteração recusada' USING ERRCODE = '42501';
END;
$$;
CREATE TRIGGER auditoria_imutavel BEFORE UPDATE OR DELETE ON "EventoAuditoria" FOR EACH STATEMENT EXECUTE FUNCTION impedir_mutacao_trilha();
CREATE TRIGGER auditoria_sem_truncate BEFORE TRUNCATE ON "EventoAuditoria" FOR EACH STATEMENT EXECUTE FUNCTION impedir_mutacao_trilha();
CREATE TRIGGER chave_imutavel BEFORE UPDATE OR DELETE ON "ChaveClinica" FOR EACH STATEMENT EXECUTE FUNCTION impedir_mutacao_trilha();
CREATE TRIGGER chave_sem_truncate BEFORE TRUNCATE ON "ChaveClinica" FOR EACH STATEMENT EXECUTE FUNCTION impedir_mutacao_trilha();
CREATE TRIGGER nonce_imutavel BEFORE UPDATE OR DELETE ON "NonceClinico" FOR EACH STATEMENT EXECUTE FUNCTION impedir_mutacao_trilha();
CREATE TRIGGER nonce_sem_truncate BEFORE TRUNCATE ON "NonceClinico" FOR EACH STATEMENT EXECUTE FUNCTION impedir_mutacao_trilha();
CREATE FUNCTION validar_ator_auditoria() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NOT EXISTS (SELECT 1 FROM "Usuario" u JOIN "Clinica" c ON c.id = u."clinicaId" WHERE u.id = NEW."atorId" AND u."clinicaId" = NEW."clinicaId" AND u.ativo AND u."desativadoEm" IS NULL AND c.ativa) THEN
   RAISE EXCEPTION 'Ator de auditoria inválido' USING ERRCODE = '42501';
 END IF;
 RETURN NEW;
END;
$$;
CREATE TRIGGER auditoria_valida_ator BEFORE INSERT ON "EventoAuditoria" FOR EACH ROW EXECUTE FUNCTION validar_ator_auditoria();
REVOKE ALL ON "EventoAuditoria", "ChaveClinica", "NonceClinico" FROM PUBLIC;
