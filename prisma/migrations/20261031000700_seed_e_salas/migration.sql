CREATE TABLE "Sala" (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 "clinicaId" uuid NOT NULL REFERENCES "Clinica"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
 nome varchar(80) NOT NULL CHECK (nome = btrim(nome) AND length(nome) >= 2),
 ativa boolean NOT NULL DEFAULT true,
 "criadoEm" timestamptz(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 "atualizadoEm" timestamptz(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 versao integer NOT NULL DEFAULT 1 CHECK (versao > 0)
);
CREATE UNIQUE INDEX "Sala_clinicaId_nome_key" ON "Sala" ("clinicaId", nome);
CREATE TABLE "MarcadorSeedFicticio" (
 id varchar(32) PRIMARY KEY CHECK (id = 'clinica-ficticia-v1'),
 "clinicaId" uuid NOT NULL UNIQUE REFERENCES "Clinica"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
 "criadoEm" timestamptz(6) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
