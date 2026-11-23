CREATE TABLE "RegistroPsicologico" (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 "clinicaId" uuid NOT NULL REFERENCES "Clinica"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
 "pacienteId" uuid NOT NULL REFERENCES "Paciente"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
 "prontuarioId" uuid NOT NULL REFERENCES "Prontuario"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
 "autorUsuarioId" uuid NOT NULL REFERENCES "Usuario"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
 "autorProfissionalId" uuid NOT NULL REFERENCES "Profissional"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
 "chaveCriacao" uuid NOT NULL,
 tipo varchar(16) NOT NULL CHECK(tipo IN ('registro','adendo')),
 estado varchar(16) NOT NULL CHECK(estado IN ('rascunho','finalizado')),
 "adendoDeId" uuid REFERENCES "RegistroPsicologico"(id) ON DELETE RESTRICT ON UPDATE NO ACTION,
 
 "conteudoCifrado" jsonb NOT NULL CHECK(jsonb_typeof("conteudoCifrado")='object' AND "conteudoCifrado" ?& ARRAY['v','alg','keyId','nonce','tag','cifra'] AND "conteudoCifrado"->>'alg'='A256GCM' AND "conteudoCifrado"->>'v'='1'),
 "conteudoInicialCifrado" jsonb NOT NULL,
 versao integer NOT NULL DEFAULT 1 CHECK(versao>0),
 "criadoEm" timestamptz(3) NOT NULL DEFAULT clock_timestamp(),
 "atualizadoEm" timestamptz(3) NOT NULL DEFAULT clock_timestamp(),
 "finalizadoEm" timestamptz(3),
 UNIQUE("autorUsuarioId","chaveCriacao"),
 CHECK((tipo='adendo')=("adendoDeId" IS NOT NULL)),
 CHECK((estado='finalizado')=("finalizadoEm" IS NOT NULL))
);
CREATE INDEX "RegistroPsicologico_prontuarioId_criadoEm_id_idx" ON "RegistroPsicologico"("prontuarioId","criadoEm",id);
CREATE TABLE "NotaPrivada" (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 "clinicaId" uuid NOT NULL REFERENCES "Clinica"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
 "pacienteId" uuid NOT NULL REFERENCES "Paciente"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
 "prontuarioId" uuid NOT NULL REFERENCES "Prontuario"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
 "autorUsuarioId" uuid NOT NULL REFERENCES "Usuario"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
 "autorProfissionalId" uuid NOT NULL REFERENCES "Profissional"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
 "chaveCriacao" uuid NOT NULL,
 tipo varchar(16) NOT NULL CHECK(tipo IN ('nota','adendo')),
 estado varchar(16) NOT NULL CHECK(estado IN ('rascunho','finalizado')),
 "adendoDeId" uuid REFERENCES "NotaPrivada"(id) ON DELETE RESTRICT ON UPDATE NO ACTION,
 "registroPsicologicoId" uuid NOT NULL REFERENCES "RegistroPsicologico"(id) ON DELETE RESTRICT ON UPDATE NO ACTION,
 "conteudoCifrado" jsonb NOT NULL CHECK(jsonb_typeof("conteudoCifrado")='object' AND "conteudoCifrado" ?& ARRAY['v','alg','keyId','nonce','tag','cifra'] AND "conteudoCifrado"->>'alg'='A256GCM' AND "conteudoCifrado"->>'v'='1'),
 "conteudoInicialCifrado" jsonb NOT NULL,
 versao integer NOT NULL DEFAULT 1 CHECK(versao>0),
 "criadoEm" timestamptz(3) NOT NULL DEFAULT clock_timestamp(),
 "atualizadoEm" timestamptz(3) NOT NULL DEFAULT clock_timestamp(),
 "finalizadoEm" timestamptz(3),
 UNIQUE("autorUsuarioId","chaveCriacao"),
 CHECK((tipo='adendo')=("adendoDeId" IS NOT NULL)),
 CHECK((estado='finalizado')=("finalizadoEm" IS NOT NULL))
);
CREATE INDEX "NotaPrivada_prontuarioId_criadoEm_id_idx" ON "NotaPrivada"("prontuarioId","criadoEm",id);

CREATE INDEX "NotaPrivada_registroPsicologicoId_criadoEm_id_idx" ON "NotaPrivada"("registroPsicologicoId","criadoEm",id);
CREATE UNIQUE INDEX "NotaPrivada_registro_principal_key" ON "NotaPrivada"("registroPsicologicoId") WHERE tipo='nota';
CREATE FUNCTION validar_registro_psicologia() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE pai jsonb; tipo_principal text;
BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Registro psicologico nao pode ser excluido'; END IF;
 tipo_principal:=CASE WHEN TG_TABLE_NAME='NotaPrivada' THEN 'nota' ELSE 'registro' END;
 IF (SELECT count(*) FROM jsonb_object_keys(NEW."conteudoCifrado"))<>6 OR NOT EXISTS(SELECT 1 FROM "NonceClinico" n WHERE n."keyId"=NEW."conteudoCifrado"->>'keyId' AND n.nonce=NEW."conteudoCifrado"->>'nonce') THEN RAISE EXCEPTION 'Envelope clinico invalido'; END IF;
 IF TG_OP='UPDATE' THEN
  IF OLD.estado='finalizado' OR OLD.tipo='adendo' OR (to_jsonb(NEW)-ARRAY['conteudoCifrado','estado','versao','atualizadoEm','finalizadoEm']) IS DISTINCT FROM (to_jsonb(OLD)-ARRAY['conteudoCifrado','estado','versao','atualizadoEm','finalizadoEm']) OR NEW.versao<>OLD.versao+1 THEN RAISE EXCEPTION 'Identidade ou versao psicologica invalida'; END IF;
  IF NEW.estado='finalizado' THEN
   IF NEW."conteudoCifrado" IS DISTINCT FROM OLD."conteudoCifrado" THEN RAISE EXCEPTION 'Finalizacao nao altera conteudo'; END IF;
   NEW."finalizadoEm"=clock_timestamp();
  ELSE NEW."finalizadoEm"=NULL;
  END IF;
  NEW."atualizadoEm"=clock_timestamp();
 ELSE
  IF NEW.versao<>1 OR NEW."conteudoCifrado" IS DISTINCT FROM NEW."conteudoInicialCifrado" OR (NEW.tipo=tipo_principal AND NEW.estado<>'rascunho') OR (NEW.tipo='adendo' AND NEW.estado<>'finalizado') THEN RAISE EXCEPTION 'Registro inicial invalido'; END IF;
  IF NEW.tipo='adendo' THEN
   EXECUTE format('SELECT to_jsonb(p) FROM %I p WHERE id=$1',TG_TABLE_NAME) INTO pai USING NEW."adendoDeId";
   IF pai IS NULL OR pai->>'tipo'<>tipo_principal OR pai->>'estado'<>'finalizado' OR (pai-ARRAY['id','tipo','estado','adendoDeId','conteudoCifrado','conteudoInicialCifrado','chaveCriacao','versao','criadoEm','atualizadoEm','finalizadoEm']) IS DISTINCT FROM (to_jsonb(NEW)-ARRAY['id','tipo','estado','adendoDeId','conteudoCifrado','conteudoInicialCifrado','chaveCriacao','versao','criadoEm','atualizadoEm','finalizadoEm']) THEN RAISE EXCEPTION 'Adendo psicologico incompativel'; END IF;
   NEW."finalizadoEm"=clock_timestamp();
  END IF;
 END IF;
 IF NOT EXISTS(SELECT 1 FROM "Prontuario" p WHERE p.id=NEW."prontuarioId" AND p.especialidade='psicologia' AND (p."clinicaId",p."pacienteId",p."autorUsuarioId",p."autorProfissionalId")=(NEW."clinicaId",NEW."pacienteId",NEW."autorUsuarioId",NEW."autorProfissionalId")) THEN RAISE EXCEPTION 'Raiz psicologica incompativel'; END IF;
 IF TG_TABLE_NAME='NotaPrivada' THEN
  SELECT to_jsonb(p) INTO pai FROM "RegistroPsicologico" p WHERE p.id=(to_jsonb(NEW)->>'registroPsicologicoId')::uuid;
  IF pai IS NULL OR pai->>'tipo'<>'registro' OR pai->>'estado'<>'finalizado' OR (pai->>'clinicaId',pai->>'pacienteId',pai->>'prontuarioId',pai->>'autorUsuarioId',pai->>'autorProfissionalId') IS DISTINCT FROM (NEW."clinicaId"::text,NEW."pacienteId"::text,NEW."prontuarioId"::text,NEW."autorUsuarioId"::text,NEW."autorProfissionalId"::text) THEN RAISE EXCEPTION 'Nota exige registro profissional finalizado compativel'; END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER "RegistroPsicologico_contexto" BEFORE INSERT OR UPDATE OR DELETE ON "RegistroPsicologico" FOR EACH ROW EXECUTE FUNCTION validar_registro_psicologia();
CREATE TRIGGER "NotaPrivada_contexto" BEFORE INSERT OR UPDATE OR DELETE ON "NotaPrivada" FOR EACH ROW EXECUTE FUNCTION validar_registro_psicologia();
ALTER TABLE "EventoProntuario" DROP CONSTRAINT "EventoProntuario_tipo_check";
ALTER TABLE "EventoProntuario" ADD CONSTRAINT "EventoProntuario_tipo_check" CHECK(tipo IN ('abertura','avaliacao','finalizacao','finalizacao_psicologica','evolucao','plano','exercicios','registro_psicologico','adendo'));
CREATE OR REPLACE FUNCTION validar_evento_prontuario() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE e "Especialidade";
BEGIN
 IF TG_OP='UPDATE' OR TG_OP='DELETE' THEN RAISE EXCEPTION 'Evento clinico imutavel'; END IF;
 SELECT especialidade INTO e FROM "Prontuario" WHERE id=NEW."prontuarioId";
 IF (NEW.tipo IN ('avaliacao','finalizacao','evolucao','plano','exercicios') AND e<>'fisioterapia') OR (NEW.tipo IN ('registro_psicologico','finalizacao_psicologica') AND e<>'psicologia') OR (NEW.tipo='abertura' AND NEW."registroId"<>NEW."prontuarioId") THEN RAISE EXCEPTION 'Tipo de evento incompativel'; END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON "RegistroPsicologico","NotaPrivada" FROM PUBLIC;
