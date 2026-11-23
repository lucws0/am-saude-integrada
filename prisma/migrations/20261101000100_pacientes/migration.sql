CREATE TABLE "Paciente" (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), "clinicaId" uuid NOT NULL REFERENCES "Clinica"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
 nome varchar(150) NOT NULL CHECK (nome = btrim(nome) AND length(nome) >= 2), "nomeBusca" varchar(150) NOT NULL,
 "nomeSocial" varchar(150), "nomeSocialBusca" varchar(150), nascimento date NOT NULL,
 documento varchar(11) CHECK (documento ~ '^[0-9]{11}$'), telefone varchar(16), email varchar(254),
 logradouro varchar(150), numero varchar(20), complemento varchar(80), bairro varchar(80), cidade varchar(80), uf char(2), cep varchar(8),
 situacao varchar(12) NOT NULL DEFAULT 'ativo' CHECK (situacao IN ('ativo', 'arquivado')),
 "arquivadoEm" timestamptz(6), "arquivadoPorId" uuid,
 "criadoEm" timestamptz(6) NOT NULL DEFAULT CURRENT_TIMESTAMP, "atualizadoEm" timestamptz(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 versao integer NOT NULL DEFAULT 1 CHECK (versao > 0),
 CONSTRAINT "Paciente_arquivamento" CHECK ((situacao = 'ativo' AND "arquivadoEm" IS NULL AND "arquivadoPorId" IS NULL) OR (situacao = 'arquivado' AND "arquivadoEm" IS NOT NULL AND "arquivadoPorId" IS NOT NULL))
);
CREATE UNIQUE INDEX "Paciente_clinicaId_documento_key" ON "Paciente" ("clinicaId", documento);
CREATE INDEX "Paciente_clinicaId_situacao_id_idx" ON "Paciente" ("clinicaId", situacao, id);
CREATE INDEX "Paciente_clinicaId_nomeBusca_nascimento_idx" ON "Paciente" ("clinicaId", "nomeBusca", nascimento);
CREATE TABLE "VinculoAssistencial" (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), "clinicaId" uuid NOT NULL REFERENCES "Clinica"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
 "pacienteId" uuid NOT NULL REFERENCES "Paciente"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
 "profissionalId" uuid NOT NULL REFERENCES "Profissional"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
 ativo boolean NOT NULL DEFAULT true, finalidade varchar(16) NOT NULL DEFAULT 'assistencia' CHECK (finalidade = 'assistencia'),
 "iniciaEm" timestamptz(6) NOT NULL, "encerraEm" timestamptz(6), CHECK ("encerraEm" IS NULL OR "encerraEm" > "iniciaEm")
);
CREATE INDEX "VinculoAssistencial_clinicaId_pacienteId_profissionalId_idx" ON "VinculoAssistencial" ("clinicaId", "pacienteId", "profissionalId");
CREATE FUNCTION validar_clinica_vinculo() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NOT EXISTS (SELECT 1 FROM "Paciente" WHERE id = NEW."pacienteId" AND "clinicaId" = NEW."clinicaId") OR NOT EXISTS (SELECT 1 FROM "Profissional" WHERE id = NEW."profissionalId" AND "clinicaId" = NEW."clinicaId") THEN
 RAISE EXCEPTION 'Vínculo fora da clínica' USING ERRCODE = '23514'; END IF;
 RETURN NEW;
END;
$$;
CREATE TRIGGER vinculo_mesma_clinica BEFORE INSERT OR UPDATE ON "VinculoAssistencial" FOR EACH ROW EXECUTE FUNCTION validar_clinica_vinculo();
