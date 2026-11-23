BEGIN;
CREATE TABLE "ProcessamentoMensalidade" (
 "contratoId" uuid PRIMARY KEY REFERENCES "ContratoMensalidade"(id),
 "clinicaId" uuid NOT NULL REFERENCES "Clinica"(id),
 "atorId" uuid NOT NULL REFERENCES "Usuario"(id),
 versao integer NOT NULL DEFAULT 1 CHECK(versao>0),
 "falhasConsecutivas" integer NOT NULL DEFAULT 0 CHECK("falhasConsecutivas" BETWEEN 0 AND 20),
 resultado varchar(12) NOT NULL CHECK(resultado IN ('pendente','concluido','falha')),
 codigo varchar(32) CHECK(codigo IN ('auditoria_indisponivel','contexto_indisponivel','concorrencia','operacao_indisponivel')),
 "tentarApos" timestamptz(3) NOT NULL CHECK(isfinite("tentarApos")),
 "atualizadoEm" timestamptz(3) NOT NULL CHECK(isfinite("atualizadoEm")),
 CHECK((resultado='falha' AND "falhasConsecutivas">0 AND codigo IS NOT NULL) OR (resultado<>'falha' AND "falhasConsecutivas"=0 AND codigo IS NULL))
);
CREATE INDEX "ProcessamentoMensalidade_agenda_idx" ON "ProcessamentoMensalidade"("clinicaId","tentarApos","contratoId");
CREATE FUNCTION proteger_processamento_mensalidade() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Estado operacional exige historico'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('recebiveis:'||NEW."clinicaId"::text,0));
 IF (TG_OP='INSERT' AND NEW.versao<>1) OR (TG_OP='UPDATE' AND (NEW.versao<>OLD.versao+1 OR (NEW."contratoId",NEW."clinicaId") IS DISTINCT FROM (OLD."contratoId",OLD."clinicaId"))) THEN RAISE EXCEPTION 'Versao operacional divergente'; END IF;
 IF NOT EXISTS(SELECT 1 FROM "ContratoMensalidade" WHERE id=NEW."contratoId" AND "clinicaId"=NEW."clinicaId") OR NOT EXISTS(SELECT 1 FROM "Usuario" u JOIN "UsuarioPerfil" up ON up."usuarioId"=u.id JOIN "Perfil" p ON p.id=up."perfilId" JOIN "Clinica" cl ON cl.id=u."clinicaId" WHERE u.id=NEW."atorId" AND u."clinicaId"=NEW."clinicaId" AND u.ativo AND u."desativadoEm" IS NULL AND cl.ativa AND p.codigo IN ('admin','financeiro')) THEN RAISE EXCEPTION 'Estado operacional fora do escopo'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER "ProcessamentoMensalidade_proteger" BEFORE INSERT OR UPDATE OR DELETE ON "ProcessamentoMensalidade" FOR EACH ROW EXECUTE FUNCTION proteger_processamento_mensalidade();
REVOKE ALL ON "ProcessamentoMensalidade" FROM PUBLIC;
COMMIT;
