ALTER TABLE "RegistroFisioterapia" ADD COLUMN "sessaoId" uuid REFERENCES "Sessao"(id) ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "RegistroFisioterapia" DROP CONSTRAINT "RegistroFisioterapia_tipo_check";
ALTER TABLE "RegistroFisioterapia" ADD CONSTRAINT "RegistroFisioterapia_tipo_check" CHECK(tipo IN ('avaliacao','evolucao','plano','exercicios','adendo'));
ALTER TABLE "RegistroFisioterapia" ADD CONSTRAINT "RegistroFisioterapia_sessao_tipo_check" CHECK((tipo='evolucao')=("sessaoId" IS NOT NULL));
CREATE UNIQUE INDEX "RegistroFisioterapia_evolucao_sessao_key" ON "RegistroFisioterapia"("sessaoId") WHERE tipo='evolucao';
CREATE OR REPLACE FUNCTION validar_registro_fisioterapia() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Registro clinico nao pode ser excluido'; END IF;
 IF (SELECT count(*) FROM jsonb_object_keys(NEW."conteudoCifrado"))<>6 OR NOT EXISTS (SELECT 1 FROM "NonceClinico" n WHERE n."keyId"=NEW."conteudoCifrado"->>'keyId' AND n.nonce=NEW."conteudoCifrado"->>'nonce') THEN RAISE EXCEPTION 'Envelope clinico invalido'; END IF;
 IF TG_OP='UPDATE' THEN
  IF OLD.estado='finalizado' OR OLD.tipo='adendo' OR (NEW.id,NEW."clinicaId",NEW."pacienteId",NEW."prontuarioId",NEW."autorUsuarioId",NEW."autorProfissionalId",NEW."chaveCriacao",NEW.tipo,NEW."sessaoId",NEW."adendoDeId",NEW."criadoEm",NEW."conteudoInicialCifrado") IS DISTINCT FROM (OLD.id,OLD."clinicaId",OLD."pacienteId",OLD."prontuarioId",OLD."autorUsuarioId",OLD."autorProfissionalId",OLD."chaveCriacao",OLD.tipo,OLD."sessaoId",OLD."adendoDeId",OLD."criadoEm",OLD."conteudoInicialCifrado") OR NEW.versao<>OLD.versao+1 THEN RAISE EXCEPTION 'Estado ou identidade clinica invalida'; END IF;
  IF NEW.estado='finalizado' THEN
   IF NEW."conteudoCifrado" IS DISTINCT FROM OLD."conteudoCifrado" THEN RAISE EXCEPTION 'Finalizacao nao altera conteudo'; END IF;
   NEW."finalizadoEm"=clock_timestamp();
  ELSE NEW."finalizadoEm"=NULL;
  END IF;
  NEW."atualizadoEm"=clock_timestamp();
 ELSE
  IF NEW.versao<>1 OR NEW."conteudoCifrado" IS DISTINCT FROM NEW."conteudoInicialCifrado" OR (NEW.tipo<>'adendo' AND NEW.estado<>'rascunho') OR (NEW.tipo='adendo' AND NEW.estado<>'finalizado') THEN RAISE EXCEPTION 'Registro inicial invalido'; END IF;
  IF NEW.tipo='adendo' THEN
   IF NOT EXISTS (SELECT 1 FROM "RegistroFisioterapia" p WHERE p.id=NEW."adendoDeId" AND p.tipo IN ('avaliacao','evolucao','plano','exercicios') AND p.estado='finalizado' AND (p."clinicaId",p."pacienteId",p."prontuarioId",p."autorUsuarioId",p."autorProfissionalId")=(NEW."clinicaId",NEW."pacienteId",NEW."prontuarioId",NEW."autorUsuarioId",NEW."autorProfissionalId")) THEN RAISE EXCEPTION 'Adendo incompativel'; END IF;
   NEW."finalizadoEm"=clock_timestamp();
  END IF;
 END IF;
 IF NEW.tipo='evolucao' AND NOT EXISTS (SELECT 1 FROM "Sessao" s WHERE s.id=NEW."sessaoId" AND (s."clinicaId",s."pacienteId",s."profissionalId")=(NEW."clinicaId",NEW."pacienteId",NEW."autorProfissionalId") AND s.snapshot->>'especialidade'='fisioterapia' AND s.status='compareceu' AND s.inicio<=clock_timestamp()) THEN RAISE EXCEPTION 'Sessao incompativel com evolucao'; END IF;
 IF NOT EXISTS (SELECT 1 FROM "Prontuario" p WHERE p.id=NEW."prontuarioId" AND p.especialidade='fisioterapia' AND (p."clinicaId",p."pacienteId",p."autorUsuarioId",p."autorProfissionalId")=(NEW."clinicaId",NEW."pacienteId",NEW."autorUsuarioId",NEW."autorProfissionalId")) THEN RAISE EXCEPTION 'Contexto clinico incompativel'; END IF;
 RETURN NEW;
END $$;
