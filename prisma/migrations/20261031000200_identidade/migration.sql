CREATE TYPE "CodigoPerfil" AS ENUM ('admin','recepcao','psicologo','fisioterapeuta','financeiro');
CREATE TYPE "Especialidade" AS ENUM ('psicologia','fisioterapia');
CREATE TYPE "Conselho" AS ENUM ('CRP','CREFITO');

CREATE TABLE "Clinica" (id uuid NOT NULL DEFAULT gen_random_uuid(), "criadoEm" timestamptz(6) NOT NULL DEFAULT CURRENT_TIMESTAMP, "atualizadoEm" timestamptz(6) NOT NULL DEFAULT CURRENT_TIMESTAMP, versao integer NOT NULL DEFAULT 1 CHECK (versao > 0), nome varchar(150) NOT NULL, "fusoHorario" varchar(64) NOT NULL DEFAULT 'America/Maceio', unica boolean NOT NULL DEFAULT true CHECK (unica), ativa boolean NOT NULL DEFAULT true, CONSTRAINT "Clinica_pkey" PRIMARY KEY (id));
ALTER TABLE "Clinica" ADD CONSTRAINT "Clinica_nome_valido" CHECK (nome = btrim(nome) AND length(nome) >= 2);

CREATE TABLE "Usuario" (id uuid NOT NULL DEFAULT gen_random_uuid(), "criadoEm" timestamptz(6) NOT NULL DEFAULT CURRENT_TIMESTAMP, "atualizadoEm" timestamptz(6) NOT NULL DEFAULT CURRENT_TIMESTAMP, versao integer NOT NULL DEFAULT 1 CHECK (versao > 0), "clinicaId" uuid NOT NULL REFERENCES "Clinica"(id) ON DELETE RESTRICT ON UPDATE CASCADE, nome varchar(150) NOT NULL, email varchar(254) NOT NULL, "senhaHash" text, ativo boolean NOT NULL DEFAULT false,
CONSTRAINT "Usuario_email_canonico" CHECK (email = lower(btrim(email)) AND email ~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$'),
CONSTRAINT "Usuario_ativo_com_senha" CHECK (NOT ativo OR ("senhaHash" IS NOT NULL AND length(btrim("senhaHash")) > 0)), CONSTRAINT "Usuario_pkey" PRIMARY KEY (id));
ALTER TABLE "Usuario" ADD CONSTRAINT "Usuario_nome_valido" CHECK (nome = btrim(nome) AND length(nome) >= 2);

CREATE TABLE "Perfil" (id uuid NOT NULL DEFAULT gen_random_uuid(), "criadoEm" timestamptz(6) NOT NULL DEFAULT CURRENT_TIMESTAMP, "atualizadoEm" timestamptz(6) NOT NULL DEFAULT CURRENT_TIMESTAMP, versao integer NOT NULL DEFAULT 1 CHECK (versao > 0), codigo "CodigoPerfil" NOT NULL, nome varchar(80) NOT NULL, CONSTRAINT "Perfil_pkey" PRIMARY KEY (id));
ALTER TABLE "Perfil" ADD CONSTRAINT "Perfil_nome_valido" CHECK (nome = btrim(nome) AND length(nome) >= 2);

CREATE TABLE "UsuarioPerfil" (id uuid NOT NULL DEFAULT gen_random_uuid(), "criadoEm" timestamptz(6) NOT NULL DEFAULT CURRENT_TIMESTAMP, "atualizadoEm" timestamptz(6) NOT NULL DEFAULT CURRENT_TIMESTAMP, versao integer NOT NULL DEFAULT 1 CHECK (versao > 0), "usuarioId" uuid NOT NULL REFERENCES "Usuario"(id) ON DELETE RESTRICT ON UPDATE CASCADE, "perfilId" uuid NOT NULL REFERENCES "Perfil"(id) ON DELETE RESTRICT ON UPDATE CASCADE, CONSTRAINT "UsuarioPerfil_pkey" PRIMARY KEY (id));

CREATE TABLE "Profissional" (id uuid NOT NULL DEFAULT gen_random_uuid(), "criadoEm" timestamptz(6) NOT NULL DEFAULT CURRENT_TIMESTAMP, "atualizadoEm" timestamptz(6) NOT NULL DEFAULT CURRENT_TIMESTAMP, versao integer NOT NULL DEFAULT 1 CHECK (versao > 0), "clinicaId" uuid NOT NULL REFERENCES "Clinica"(id) ON DELETE RESTRICT ON UPDATE CASCADE, "usuarioId" uuid REFERENCES "Usuario"(id) ON DELETE RESTRICT ON UPDATE CASCADE, nome varchar(150) NOT NULL, ativo boolean NOT NULL DEFAULT true, CONSTRAINT "Profissional_pkey" PRIMARY KEY (id));
ALTER TABLE "Profissional" ADD CONSTRAINT "Profissional_nome_valido" CHECK (nome = btrim(nome) AND length(nome) >= 2);

CREATE TABLE "HabilitacaoProfissional" (id uuid NOT NULL DEFAULT gen_random_uuid(), "criadoEm" timestamptz(6) NOT NULL DEFAULT CURRENT_TIMESTAMP, "atualizadoEm" timestamptz(6) NOT NULL DEFAULT CURRENT_TIMESTAMP, versao integer NOT NULL DEFAULT 1 CHECK (versao > 0), "profissionalId" uuid NOT NULL REFERENCES "Profissional"(id) ON DELETE RESTRICT ON UPDATE CASCADE, especialidade "Especialidade" NOT NULL, conselho "Conselho" NOT NULL, regiao integer NOT NULL CHECK (regiao BETWEEN 1 AND 999), uf char(2) NOT NULL CHECK (uf IN ('AC','AL','AP','AM','BA','CE','DF','ES','GO','MA','MT','MS','MG','PA','PB','PR','PE','PI','RJ','RN','RS','RO','RR','SC','SP','SE','TO')), "numeroRegistro" varchar(30) NOT NULL CHECK ("numeroRegistro" ~ '^[A-Z0-9]+([-/][A-Z0-9]+)*$'), ativo boolean NOT NULL DEFAULT true,
CONSTRAINT "Habilitacao_conselho_compativel" CHECK ((especialidade = 'psicologia' AND conselho = 'CRP') OR (especialidade = 'fisioterapia' AND conselho = 'CREFITO')), CONSTRAINT "HabilitacaoProfissional_pkey" PRIMARY KEY (id));
CREATE UNIQUE INDEX "Clinica_unica_key" ON "Clinica" ("unica");
CREATE UNIQUE INDEX "Usuario_email_key" ON "Usuario" ("email");
CREATE INDEX "Usuario_clinicaId_ativo_idx" ON "Usuario" ("clinicaId", "ativo");
CREATE UNIQUE INDEX "Perfil_codigo_key" ON "Perfil" ("codigo");
CREATE UNIQUE INDEX "UsuarioPerfil_usuarioId_perfilId_key" ON "UsuarioPerfil" ("usuarioId", "perfilId");
CREATE INDEX "UsuarioPerfil_perfilId_idx" ON "UsuarioPerfil" ("perfilId");
CREATE UNIQUE INDEX "Profissional_usuarioId_key" ON "Profissional" ("usuarioId");
CREATE INDEX "Profissional_clinicaId_ativo_idx" ON "Profissional" ("clinicaId", "ativo");
CREATE UNIQUE INDEX "HabilitacaoProfissional_conselho_regiao_numeroRegistro_key" ON "HabilitacaoProfissional" ("conselho", "regiao", "numeroRegistro");
CREATE UNIQUE INDEX "HabilitacaoProfissional_profissionalId_especialidade_key" ON "HabilitacaoProfissional" ("profissionalId", "especialidade");
INSERT INTO "Perfil" (codigo, nome) VALUES ('admin', 'Administrador'), ('recepcao', 'Recepção'), ('psicologo', 'Psicólogo'), ('fisioterapeuta', 'Fisioterapeuta'), ('financeiro', 'Financeiro');
