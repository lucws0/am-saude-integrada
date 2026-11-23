ALTER TABLE "SerieRecorrente"
 ADD COLUMN "anteriorId" uuid UNIQUE REFERENCES "SerieRecorrente"(id) ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED,
 ADD COLUMN "aPartirDe" varchar(16),
 ADD COLUMN "motivoSucessao" varchar(300),
 ADD CONSTRAINT serie_sucessao_campos CHECK (
  ("anteriorId" IS NULL AND "aPartirDe" IS NULL AND "motivoSucessao" IS NULL) OR
  ("anteriorId" IS NOT NULL AND "aPartirDe" IS NOT NULL AND "motivoSucessao" IS NOT NULL AND "aPartirDe" ~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$' AND length("motivoSucessao") BETWEEN 10 AND 300));
CREATE TABLE "PosicaoPreservadaSerie" (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 "serieId" uuid NOT NULL REFERENCES "SerieRecorrente"(id) ON DELETE RESTRICT,
 "identidadeOriginal" varchar(16) NOT NULL CHECK("identidadeOriginal" ~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$'),
 "origemOcorrenciaId" uuid NOT NULL REFERENCES "OcorrenciaSerie"(id) ON DELETE RESTRICT,
 UNIQUE("serieId","identidadeOriginal"), UNIQUE("serieId","origemOcorrenciaId")
);
CREATE FUNCTION conferir_sucessao_serie() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW."anteriorId" IS NOT NULL AND NOT EXISTS (
  SELECT 1 FROM "SerieRecorrente" a WHERE a.id=NEW."anteriorId" AND
  (a."clinicaId",a."pacienteId",a."profissionalId",a."servicoId",a."fusoHorario")=
  (NEW."clinicaId",NEW."pacienteId",NEW."profissionalId",NEW."servicoId",NEW."fusoHorario")) THEN
  RAISE EXCEPTION 'Sucessora incompatível com origem' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END;
$$;
CREATE TRIGGER serie_sucessao_coerente BEFORE INSERT ON "SerieRecorrente" FOR EACH ROW EXECUTE FUNCTION conferir_sucessao_serie();
CREATE FUNCTION conferir_posicao_preservada() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NOT EXISTS (SELECT 1 FROM "SerieRecorrente" r JOIN "OcorrenciaSerie" o ON o.id=NEW."origemOcorrenciaId"
 JOIN "Sessao" s ON s.id=o."sessaoId" WHERE r.id=NEW."serieId" AND r."anteriorId" IS NOT NULL AND
 (r."clinicaId",r."pacienteId",r."profissionalId",r."servicoId")=(s."clinicaId",s."pacienteId",s."profissionalId",s."servicoId") AND (o."serieId"=r."anteriorId" OR EXISTS (SELECT 1 FROM "PosicaoPreservadaSerie" p WHERE p."serieId"=r."anteriorId" AND p."origemOcorrenciaId"=o.id))) THEN
 RAISE EXCEPTION 'Posição preservada incompatível' USING ERRCODE='23514'; END IF;
 IF EXISTS (SELECT 1 FROM "OcorrenciaSerie" o WHERE o."serieId"=NEW."serieId" AND o."identidadeOriginal"=NEW."identidadeOriginal") THEN
 RAISE EXCEPTION 'Posição já materializada' USING ERRCODE='23505'; END IF;
 RETURN NEW;
END;
$$;
CREATE TRIGGER posicao_preservada_coerente BEFORE INSERT ON "PosicaoPreservadaSerie" FOR EACH ROW EXECUTE FUNCTION conferir_posicao_preservada();
CREATE FUNCTION impedir_materializar_posicao_preservada() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF EXISTS (SELECT 1 FROM "PosicaoPreservadaSerie" p WHERE p."serieId"=NEW."serieId" AND p."identidadeOriginal"=NEW."identidadeOriginal") THEN
 RAISE EXCEPTION 'Posição preservada não pode ser materializada' USING ERRCODE='23505'; END IF;
 RETURN NEW;
END;
$$;
CREATE TRIGGER ocorrencia_respeita_preservacao BEFORE INSERT ON "OcorrenciaSerie" FOR EACH ROW EXECUTE FUNCTION impedir_materializar_posicao_preservada();
CREATE TRIGGER posicao_preservada_sem_alteracao BEFORE UPDATE ON "PosicaoPreservadaSerie" FOR EACH STATEMENT EXECUTE FUNCTION impedir_mutacao_trilha();
REVOKE ALL ON "PosicaoPreservadaSerie" FROM PUBLIC;
