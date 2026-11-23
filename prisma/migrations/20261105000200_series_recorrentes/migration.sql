CREATE TABLE "SerieRecorrente" (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 "clinicaId" uuid NOT NULL REFERENCES "Clinica"(id) ON DELETE RESTRICT,
 "pacienteId" uuid NOT NULL REFERENCES "Paciente"(id) ON DELETE RESTRICT,
 "profissionalId" uuid NOT NULL REFERENCES "Profissional"(id) ON DELETE RESTRICT,
 "servicoId" uuid NOT NULL REFERENCES "Servico"(id) ON DELETE RESTRICT,
 "registradoPorId" uuid NOT NULL,
 "chavePedido" uuid NOT NULL,
 "pedidoHash" char(64) NOT NULL CHECK("pedidoHash" ~ '^[0-9a-f]{64}$'),
 "fusoHorario" varchar(64) NOT NULL,
 regra jsonb NOT NULL CHECK(jsonb_typeof(regra)='object'),
 "criadoEm" timestamptz(6) NOT NULL DEFAULT clock_timestamp(),
 UNIQUE("clinicaId","registradoPorId","chavePedido")
);
CREATE TABLE "OcorrenciaSerie" (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 "serieId" uuid NOT NULL REFERENCES "SerieRecorrente"(id) ON DELETE RESTRICT,
 "identidadeOriginal" varchar(16) NOT NULL CHECK("identidadeOriginal" ~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$'),
 "sessaoId" uuid NOT NULL UNIQUE REFERENCES "Sessao"(id) ON DELETE RESTRICT,
 UNIQUE("serieId","identidadeOriginal")
);
CREATE FUNCTION conferir_ocorrencia_serie() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NOT EXISTS (SELECT 1 FROM "SerieRecorrente" r JOIN "Sessao" s ON s.id=NEW."sessaoId"
 WHERE r.id=NEW."serieId" AND
 (r."clinicaId",r."pacienteId",r."profissionalId",r."servicoId") =
 (s."clinicaId",s."pacienteId",s."profissionalId",s."servicoId") AND
 to_char(s.inicio AT TIME ZONE r."fusoHorario",'YYYY-MM-DD"T"HH24:MI')=NEW."identidadeOriginal") THEN
 RAISE EXCEPTION 'Ocorrência incompatível com série' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END;
$$;
CREATE TRIGGER ocorrencia_serie_coerente BEFORE INSERT ON "OcorrenciaSerie" FOR EACH ROW EXECUTE FUNCTION conferir_ocorrencia_serie();
CREATE TRIGGER serie_sem_alteracao BEFORE UPDATE ON "SerieRecorrente" FOR EACH STATEMENT EXECUTE FUNCTION impedir_mutacao_trilha();
CREATE TRIGGER ocorrencia_sem_alteracao BEFORE UPDATE ON "OcorrenciaSerie" FOR EACH STATEMENT EXECUTE FUNCTION impedir_mutacao_trilha();
REVOKE ALL ON "SerieRecorrente","OcorrenciaSerie" FROM PUBLIC;
