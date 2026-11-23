BEGIN;
CREATE TABLE "EventoExportacaoRelatorio" (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 "clinicaId" uuid NOT NULL REFERENCES "Clinica"(id),
 "atorId" uuid NOT NULL REFERENCES "Usuario"(id),
 inicio date NOT NULL CHECK(inicio BETWEEN DATE '1900-01-01' AND DATE '9998-12-31'),
 fim date NOT NULL CHECK(fim BETWEEN DATE '1900-01-01' AND DATE '9998-12-31' AND fim-inicio BETWEEN 0 AND 365),
 tipo varchar(16) NOT NULL CHECK(tipo IN ('operacional','financeiro','proprio')),
 escopo varchar(16) NOT NULL CHECK(escopo IN ('clinica','proprio')),
 "profissionalId" uuid REFERENCES "Profissional"(id),
 "fusoHorario" varchar(100) NOT NULL,
 linhas integer NOT NULL CHECK(linhas BETWEEN 1 AND 10000),
 profissionais integer NOT NULL CHECK(profissionais BETWEEN 0 AND 10000),
 "tamanhoBytes" integer NOT NULL CHECK("tamanhoBytes" BETWEEN 1 AND 2097152),
 "correlacaoId" uuid NOT NULL UNIQUE,
 "criadoEm" timestamptz(6) NOT NULL DEFAULT clock_timestamp(),
 CHECK((tipo='proprio' AND escopo='proprio' AND "profissionalId" IS NOT NULL) OR
       (tipo IN ('operacional','financeiro') AND escopo='clinica' AND "profissionalId" IS NULL)),
 CHECK(tipo<>'financeiro' OR profissionais=0)
);
CREATE INDEX "EventoExportacaoRelatorio_clinica_idx" ON "EventoExportacaoRelatorio"("clinicaId","criadoEm",id);
CREATE INDEX "EventoExportacaoRelatorio_ator_idx" ON "EventoExportacaoRelatorio"("atorId","criadoEm");
CREATE FUNCTION validar_exportacao_relatorio() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 -- Estabiliza usuário/clínica e os perfis efetivamente usados até o commit da exportação.
 PERFORM u.id FROM "Usuario" u JOIN "Clinica" c ON c.id=u."clinicaId"
 WHERE u.id=NEW."atorId" AND u."clinicaId"=NEW."clinicaId" AND u.ativo AND u."desativadoEm" IS NULL
   AND c.ativa AND c."fusoHorario"=NEW."fusoHorario" FOR SHARE OF u,c;
 IF NOT FOUND THEN RAISE EXCEPTION 'Exportacao fora do escopo autorizado' USING ERRCODE='42501'; END IF;
 PERFORM up."usuarioId" FROM "UsuarioPerfil" up JOIN "Perfil" p ON p.id=up."perfilId"
 WHERE up."usuarioId"=NEW."atorId" AND (
   (NEW.tipo='operacional' AND p.codigo IN ('admin','recepcao')) OR
   (NEW.tipo='financeiro' AND p.codigo IN ('admin','financeiro')) OR
   (NEW.tipo='proprio' AND p.codigo IN ('psicologo','fisioterapeuta'))
 ) FOR SHARE OF up;
 IF NOT FOUND THEN RAISE EXCEPTION 'Perfil nao autorizado para exportacao' USING ERRCODE='42501'; END IF;
 IF NEW.tipo='proprio' THEN
   PERFORM p.id FROM "Profissional" p
   JOIN "HabilitacaoProfissional" h ON h."profissionalId"=p.id
   JOIN "UsuarioPerfil" up ON up."usuarioId"=p."usuarioId"
   JOIN "Perfil" pf ON pf.id=up."perfilId"
   WHERE p.id=NEW."profissionalId" AND p."usuarioId"=NEW."atorId" AND p."clinicaId"=NEW."clinicaId" AND p.ativo AND h.ativo
     AND ((h.especialidade='psicologia' AND h.conselho='CRP' AND pf.codigo='psicologo') OR
          (h.especialidade='fisioterapia' AND h.conselho='CREFITO' AND pf.codigo='fisioterapeuta')) FOR SHARE OF p,h,up;
   IF NOT FOUND THEN RAISE EXCEPTION 'Profissional nao autorizado para exportacao propria' USING ERRCODE='42501'; END IF;
 END IF;
 NEW."criadoEm" := clock_timestamp();
 RETURN NEW;
END $$;
CREATE TRIGGER "EventoExportacaoRelatorio_validar" BEFORE INSERT ON "EventoExportacaoRelatorio" FOR EACH ROW EXECUTE FUNCTION validar_exportacao_relatorio();
CREATE FUNCTION impedir_mutacao_exportacao_relatorio() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'Auditoria de exportacao imutavel' USING ERRCODE='42501'; END $$;
CREATE TRIGGER "EventoExportacaoRelatorio_imutavel" BEFORE UPDATE OR DELETE OR TRUNCATE ON "EventoExportacaoRelatorio" FOR EACH STATEMENT EXECUTE FUNCTION impedir_mutacao_exportacao_relatorio();
REVOKE ALL ON "EventoExportacaoRelatorio" FROM PUBLIC;
COMMIT;
