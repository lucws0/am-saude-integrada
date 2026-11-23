BEGIN;
CREATE TABLE "FilaRelatorio" (
 id uuid PRIMARY KEY,
 "clinicaId" uuid NOT NULL REFERENCES "Clinica"(id),
 "atorId" uuid NOT NULL REFERENCES "Usuario"(id),
 chave varchar(128) NOT NULL,
 assinatura text NOT NULL,
 "autorizacaoHash" text NOT NULL,
 tipo varchar(16) NOT NULL CHECK (tipo IN ('operacional','financeiro','proprio')),
 formato varchar(3) NOT NULL CHECK (formato IN ('csv','pdf')),
 inicio date NOT NULL CHECK (inicio BETWEEN DATE '1900-01-01' AND DATE '9998-12-31'),
 fim date NOT NULL CHECK (fim BETWEEN DATE '1900-01-01' AND DATE '9998-12-31' AND fim - inicio BETWEEN 0 AND 365),
 estado varchar(16) NOT NULL DEFAULT 'pendente' CHECK (estado IN ('pendente','processando','pronto','falhou','expirado')),
 "criadoEm" timestamptz(6) NOT NULL DEFAULT clock_timestamp(),
 "expiraEm" timestamptz(6) NOT NULL,
 "disponivelEm" timestamptz(6) NOT NULL DEFAULT clock_timestamp(),
 tentativas integer NOT NULL DEFAULT 0 CHECK (tentativas BETWEEN 0 AND 3),
 token uuid,
 "leaseAte" timestamptz(6),
 envelope jsonb,
 erro varchar(32) CHECK (erro IN ('geracao_falhou')),
 UNIQUE ("clinicaId","atorId",chave),
 CHECK ((estado = 'processando') = (token IS NOT NULL AND "leaseAte" IS NOT NULL)),
 CHECK ((estado = 'pronto') = (envelope IS NOT NULL)),
 CHECK ("expiraEm" > "criadoEm")
);
CREATE INDEX "FilaRelatorio_consumo" ON "FilaRelatorio" ("clinicaId",estado,"disponivelEm");
CREATE INDEX "FilaRelatorio_dono" ON "FilaRelatorio" ("clinicaId","atorId","criadoEm");
CREATE TABLE "EventoFilaRelatorio" (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 "jobId" uuid NOT NULL REFERENCES "FilaRelatorio"(id),
 "clinicaId" uuid NOT NULL,
 "atorId" uuid NOT NULL,
 acao varchar(16) NOT NULL CHECK (acao IN ('solicitar','gerar','baixar','expirar','falhar')),
 "criadoEm" timestamptz(6) NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX "EventoFilaRelatorio_job_idx" ON "EventoFilaRelatorio" ("jobId",acao);
CREATE FUNCTION impedir_alteracao_evento_fila_relatorio() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'EventoFilaRelatorio imutavel' USING ERRCODE='42501'; END $$;
CREATE TRIGGER "EventoFilaRelatorio_imutavel" BEFORE UPDATE OR DELETE OR TRUNCATE ON "EventoFilaRelatorio"
FOR EACH STATEMENT EXECUTE FUNCTION impedir_alteracao_evento_fila_relatorio();
REVOKE ALL ON "EventoFilaRelatorio" FROM PUBLIC;
COMMIT;
