CREATE TABLE "RegistroFisioterapia" (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 "clinicaId" uuid NOT NULL REFERENCES "Clinica"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
 "pacienteId" uuid NOT NULL REFERENCES "Paciente"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
 "prontuarioId" uuid NOT NULL REFERENCES "Prontuario"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
 "autorUsuarioId" uuid NOT NULL REFERENCES "Usuario"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
 "autorProfissionalId" uuid NOT NULL REFERENCES "Profissional"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
 "chaveCriacao" uuid NOT NULL,
 tipo varchar(16) NOT NULL CHECK(tipo IN ('avaliacao','adendo')),
 estado varchar(16) NOT NULL CHECK(estado IN ('rascunho','finalizado')),
 "adendoDeId" uuid REFERENCES "RegistroFisioterapia"(id) ON DELETE RESTRICT ON UPDATE NO ACTION,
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
CREATE INDEX "RegistroFisioterapia_prontuarioId_criadoEm_id_idx" ON "RegistroFisioterapia"("prontuarioId","criadoEm",id);
CREATE FUNCTION validar_registro_fisioterapia() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Registro clinico nao pode ser excluido'; END IF;
 IF (SELECT count(*) FROM jsonb_object_keys(NEW."conteudoCifrado"))<>6 OR NOT EXISTS (SELECT 1 FROM "NonceClinico" n WHERE n."keyId"=NEW."conteudoCifrado"->>'keyId' AND n.nonce=NEW."conteudoCifrado"->>'nonce') THEN RAISE EXCEPTION 'Envelope clinico invalido'; END IF;
 IF TG_OP='UPDATE' THEN
  IF OLD.estado='finalizado' OR OLD.tipo='adendo' OR (NEW.id,NEW."clinicaId",NEW."pacienteId",NEW."prontuarioId",NEW."autorUsuarioId",NEW."autorProfissionalId",NEW."chaveCriacao",NEW.tipo,NEW."adendoDeId",NEW."criadoEm",NEW."conteudoInicialCifrado") IS DISTINCT FROM (OLD.id,OLD."clinicaId",OLD."pacienteId",OLD."prontuarioId",OLD."autorUsuarioId",OLD."autorProfissionalId",OLD."chaveCriacao",OLD.tipo,OLD."adendoDeId",OLD."criadoEm",OLD."conteudoInicialCifrado") OR NEW.versao<>OLD.versao+1 THEN RAISE EXCEPTION 'Estado ou identidade clinica invalida'; END IF;
  IF NEW.estado='finalizado' THEN
   IF NEW."conteudoCifrado" IS DISTINCT FROM OLD."conteudoCifrado" THEN RAISE EXCEPTION 'Finalizacao nao altera conteudo'; END IF;
   NEW."finalizadoEm"=clock_timestamp();
  ELSE NEW."finalizadoEm"=NULL;
  END IF;
  NEW."atualizadoEm"=clock_timestamp();
 ELSE
  IF NEW.versao<>1 OR NEW."conteudoCifrado" IS DISTINCT FROM NEW."conteudoInicialCifrado" OR (NEW.tipo='avaliacao' AND NEW.estado<>'rascunho') OR (NEW.tipo='adendo' AND NEW.estado<>'finalizado') THEN RAISE EXCEPTION 'Registro inicial invalido'; END IF;
  IF NEW.tipo='adendo' THEN
   IF NOT EXISTS (SELECT 1 FROM "RegistroFisioterapia" p WHERE p.id=NEW."adendoDeId" AND p.tipo='avaliacao' AND p.estado='finalizado' AND (p."clinicaId",p."pacienteId",p."prontuarioId",p."autorUsuarioId",p."autorProfissionalId")=(NEW."clinicaId",NEW."pacienteId",NEW."prontuarioId",NEW."autorUsuarioId",NEW."autorProfissionalId")) THEN RAISE EXCEPTION 'Adendo incompativel'; END IF;
   NEW."finalizadoEm"=clock_timestamp();
  END IF;
 END IF;
 IF NOT EXISTS (SELECT 1 FROM "Prontuario" p WHERE p.id=NEW."prontuarioId" AND p.especialidade='fisioterapia' AND (p."clinicaId",p."pacienteId",p."autorUsuarioId",p."autorProfissionalId")=(NEW."clinicaId",NEW."pacienteId",NEW."autorUsuarioId",NEW."autorProfissionalId")) THEN RAISE EXCEPTION 'Contexto clinico incompativel'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER "RegistroFisioterapia_contexto" BEFORE INSERT OR UPDATE OR DELETE ON "RegistroFisioterapia" FOR EACH ROW EXECUTE FUNCTION validar_registro_fisioterapia();
ALTER TABLE "EventoProntuario" DROP CONSTRAINT "EventoProntuario_tipo_check";
ALTER TABLE "EventoProntuario" ADD CONSTRAINT "EventoProntuario_tipo_check" CHECK(tipo IN ('abertura','avaliacao','finalizacao','evolucao','plano','exercicios','registro_psicologico','adendo'));
CREATE OR REPLACE FUNCTION validar_evento_prontuario() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE e "Especialidade";
BEGIN
 IF TG_OP = 'UPDATE' OR TG_OP = 'DELETE' THEN RAISE EXCEPTION 'Evento clinico imutavel'; END IF;
 SELECT especialidade INTO e FROM "Prontuario" WHERE id=NEW."prontuarioId";
 IF (NEW.tipo IN ('avaliacao','finalizacao','evolucao','plano','exercicios') AND e <> 'fisioterapia') OR (NEW.tipo='registro_psicologico' AND e <> 'psicologia') OR (NEW.tipo='abertura' AND NEW."registroId" <> NEW."prontuarioId") THEN RAISE EXCEPTION 'Tipo de evento incompativel'; END IF;
 RETURN NEW;
END $$;
