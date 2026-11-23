-- Aprovação por autor e parcelas clínicas cifradas, com auditoria transacional.

CREATE TABLE "AprovacaoClinicaAutor" (
  id uuid PRIMARY KEY,
  ordem bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
  "clinicaId" uuid NOT NULL REFERENCES "Clinica"(id) ON DELETE RESTRICT,
  "solicitacaoId" uuid NOT NULL REFERENCES "SolicitacaoTitular"(id) ON DELETE RESTRICT,
  "solicitacaoVersao" integer NOT NULL CHECK ("solicitacaoVersao">0),
  "pacienteId" uuid NOT NULL REFERENCES "Paciente"(id) ON DELETE RESTRICT,
  "autorUsuarioId" uuid NOT NULL REFERENCES "Usuario"(id) ON DELETE RESTRICT,
  "autorProfissionalId" uuid NOT NULL REFERENCES "Profissional"(id) ON DELETE RESTRICT,
  recurso varchar(32) NOT NULL CHECK (recurso IN ('registroPsicologico','fisioterapia')),
  acao varchar(8) NOT NULL CHECK (acao IN ('aprovar','revogar')),
  chave uuid NOT NULL,
  hash char(64) NOT NULL CHECK (hash ~ '^[a-f0-9]{64}$'),
  "identidadeHash" char(64) NOT NULL CHECK ("identidadeHash" ~ '^[a-f0-9]{64}$'),
  "fontesHash" char(64) NOT NULL CHECK ("fontesHash" ~ '^[a-f0-9]{64}$'),
  "politicaReferencia" varchar(160),
  "revogaId" uuid REFERENCES "AprovacaoClinicaAutor"(id) ON DELETE RESTRICT,
  "criadoEm" timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK ((acao='aprovar' AND "revogaId" IS NULL AND length(btrim("politicaReferencia"))>0 AND "politicaReferencia" IS NOT NULL)
    OR (acao='revogar' AND "revogaId" IS NOT NULL AND "politicaReferencia" IS NULL)),
  UNIQUE ("clinicaId","autorUsuarioId",chave),
  UNIQUE (id,"clinicaId","autorUsuarioId",hash)
);
CREATE INDEX "AprovacaoClinicaAutor_vigencia_idx" ON "AprovacaoClinicaAutor"
  ("clinicaId","solicitacaoId","autorUsuarioId","autorProfissionalId",recurso,ordem DESC);
CREATE TABLE "AuditoriaAprovacaoClinica" (
  "eventoId" uuid PRIMARY KEY,
  "clinicaId" uuid NOT NULL,
  "autorUsuarioId" uuid NOT NULL,
  hash char(64) NOT NULL,
  "criadoEm" timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY ("eventoId","clinicaId","autorUsuarioId",hash)
    REFERENCES "AprovacaoClinicaAutor"(id,"clinicaId","autorUsuarioId",hash) ON DELETE RESTRICT
);
CREATE FUNCTION conferir_aprovacao_clinica_autor() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE s "SolicitacaoTitular"; anterior "AprovacaoClinicaAutor"; especialidade_clinica text;
BEGIN
  IF current_setting('transaction_isolation')<>'serializable' THEN
    RAISE EXCEPTION 'Aprovacao exige serializable' USING ERRCODE='42501';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(NEW."clinicaId"::text||':'||NEW."pacienteId"::text,120005));
  SELECT * INTO s FROM "SolicitacaoTitular" WHERE id=NEW."solicitacaoId" FOR UPDATE;
  IF s.id IS NULL OR s."clinicaId"<>NEW."clinicaId" OR s."pacienteId"<>NEW."pacienteId"
    OR s.versao<>NEW."solicitacaoVersao" OR s.tipo NOT IN ('acesso','exportacao')
    OR s.estado NOT IN ('em_analise','aguardando_parecer')
    OR s."identidadeReferencia" IS NULL OR length(btrim(s."identidadeReferencia"))=0
    OR NEW."identidadeHash"<>encode(sha256(convert_to(to_json(s."identidadeReferencia")::text,'UTF8')),'hex') THEN
    RAISE EXCEPTION 'Aprovacao sem pedido/identidade vigente' USING ERRCODE='42501';
  END IF;
  SELECT * INTO anterior FROM "AprovacaoClinicaAutor" a
    WHERE a."clinicaId"=NEW."clinicaId" AND a."solicitacaoId"=NEW."solicitacaoId"
      AND a."autorUsuarioId"=NEW."autorUsuarioId" AND a."autorProfissionalId"=NEW."autorProfissionalId"
      AND a.recurso=NEW.recurso ORDER BY a.ordem DESC LIMIT 1 FOR SHARE;
  IF NEW.acao='revogar' AND (anterior.id IS DISTINCT FROM NEW."revogaId" OR anterior.acao<>'aprovar'
    OR anterior."fontesHash"<>NEW."fontesHash") THEN
    RAISE EXCEPTION 'Revogacao fora da propria aprovacao vigente' USING ERRCODE='42501';
  END IF;
  especialidade_clinica=CASE NEW.recurso WHEN 'registroPsicologico' THEN 'psicologia' ELSE 'fisioterapia' END;
  IF NOT EXISTS (
    SELECT 1 FROM "Usuario" u JOIN "Clinica" c ON c.id=u."clinicaId"
    JOIN "Profissional" p ON p."usuarioId"=u.id AND p."clinicaId"=u."clinicaId"
    JOIN "HabilitacaoProfissional" h ON h."profissionalId"=p.id
    JOIN "UsuarioPerfil" up ON up."usuarioId"=u.id JOIN "Perfil" perfil ON perfil.id=up."perfilId"
    JOIN "Paciente" paciente ON paciente.id=NEW."pacienteId" AND paciente."clinicaId"=c.id
    JOIN "VinculoAssistencial" v ON v."pacienteId"=paciente.id AND v."clinicaId"=c.id AND v."profissionalId"=p.id
    WHERE u.id=NEW."autorUsuarioId" AND u."clinicaId"=NEW."clinicaId" AND u.ativo
      AND u."desativadoEm" IS NULL AND c.ativa AND p.id=NEW."autorProfissionalId" AND p.ativo
      AND h.ativo AND h.especialidade::text=especialidade_clinica
      AND ((h.conselho='CRP' AND perfil.codigo='psicologo' AND especialidade_clinica='psicologia')
        OR (h.conselho='CREFITO' AND perfil.codigo='fisioterapeuta' AND especialidade_clinica='fisioterapia'))
      AND v.ativo AND v.finalidade='assistencia' AND v."iniciaEm"<=clock_timestamp()
      AND (v."encerraEm" IS NULL OR v."encerraEm">clock_timestamp())
  ) THEN RAISE EXCEPTION 'Aprovacao fora do contexto profissional' USING ERRCODE='42501'; END IF;

  NEW."criadoEm"=clock_timestamp();
  RETURN NEW;
END $$;
CREATE TRIGGER "AprovacaoClinicaAutor_contexto" BEFORE INSERT ON "AprovacaoClinicaAutor"
  FOR EACH ROW EXECUTE FUNCTION conferir_aprovacao_clinica_autor();
CREATE FUNCTION auditar_aprovacao_clinica_autor() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS(SELECT 1 FROM "AuditoriaAprovacaoClinica" t WHERE t."eventoId"=NEW.id
    AND t."clinicaId"=NEW."clinicaId" AND t."autorUsuarioId"=NEW."autorUsuarioId" AND t.hash=NEW.hash
    AND t.xmin=(pg_current_xact_id()::text)::xid) THEN
    RAISE EXCEPTION 'Aprovacao/revogacao sem auditoria' USING ERRCODE='42501';
  END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER "AprovacaoClinicaAutor_auditoria" AFTER INSERT ON "AprovacaoClinicaAutor"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION auditar_aprovacao_clinica_autor();
CREATE FUNCTION preservar_aprovacao_clinica_autor() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'Aprovacao/auditoria append-only' USING ERRCODE='42501'; END $$;
CREATE TRIGGER "AprovacaoClinicaAutor_imutavel" BEFORE UPDATE OR DELETE OR TRUNCATE ON "AprovacaoClinicaAutor"
  FOR EACH STATEMENT EXECUTE FUNCTION preservar_aprovacao_clinica_autor();
CREATE TRIGGER "AuditoriaAprovacaoClinica_imutavel" BEFORE UPDATE OR DELETE OR TRUNCATE ON "AuditoriaAprovacaoClinica"
  FOR EACH STATEMENT EXECUTE FUNCTION preservar_aprovacao_clinica_autor();
REVOKE ALL ON "AprovacaoClinicaAutor","AuditoriaAprovacaoClinica" FROM PUBLIC;

CREATE TABLE "ParcelaExportacaoClinica" (
  id uuid PRIMARY KEY,
  "clinicaId" uuid NOT NULL REFERENCES "Clinica"(id) ON DELETE RESTRICT,
  "solicitacaoId" uuid NOT NULL REFERENCES "SolicitacaoTitular"(id) ON DELETE RESTRICT,
  "solicitacaoVersao" integer NOT NULL CHECK ("solicitacaoVersao">0),
  "pacienteId" uuid NOT NULL REFERENCES "Paciente"(id) ON DELETE RESTRICT,
  "autorUsuarioId" uuid NOT NULL REFERENCES "Usuario"(id) ON DELETE RESTRICT,
  "autorProfissionalId" uuid NOT NULL REFERENCES "Profissional"(id) ON DELETE RESTRICT,
  recurso varchar(32) NOT NULL CHECK (recurso IN ('registroPsicologico','fisioterapia')),
  "aprovacaoId" uuid NOT NULL REFERENCES "AprovacaoClinicaAutor"(id) ON DELETE RESTRICT,
  "aprovacaoHash" char(64) NOT NULL CHECK ("aprovacaoHash" ~ '^[a-f0-9]{64}$'),
  "correlacaoId" uuid NOT NULL UNIQUE,
  "fontesHash" char(64) NOT NULL CHECK ("fontesHash" ~ '^[a-f0-9]{64}$'),
  "quantidadeFontes" integer NOT NULL CHECK ("quantidadeFontes" BETWEEN 1 AND 100),
  "conteudoCifrado" jsonb NOT NULL CHECK (jsonb_typeof("conteudoCifrado")='object'),
  "ttlMinutos" integer NOT NULL CHECK ("ttlMinutos" BETWEEN 1 AND 1440),
  politica varchar(160) NOT NULL CHECK (length(btrim(politica))>0),
  "criadoEm" timestamptz NOT NULL,
  "expiraEm" timestamptz NOT NULL,
  CHECK ("expiraEm"="criadoEm"+make_interval(mins=>"ttlMinutos")),
  UNIQUE(id,"clinicaId","autorUsuarioId","correlacaoId")
);
CREATE INDEX "ParcelaExportacaoClinica_pedido_idx" ON "ParcelaExportacaoClinica"("clinicaId","solicitacaoId","solicitacaoVersao",id);
CREATE INDEX "ParcelaExportacaoClinica_autor_idx" ON "ParcelaExportacaoClinica"("clinicaId","autorUsuarioId","criadoEm",id);
CREATE INDEX "ParcelaExportacaoClinica_expiracao_idx" ON "ParcelaExportacaoClinica"("expiraEm",id);
CREATE TABLE "EventoParcelaExportacaoClinica" (
  "parcelaId" uuid PRIMARY KEY,
  "clinicaId" uuid NOT NULL,
  "atorId" uuid NOT NULL,
  "correlacaoId" uuid NOT NULL UNIQUE,
  acao varchar(16) NOT NULL CHECK (acao='preparar'),
  "criadoEm" timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY ("parcelaId","clinicaId","atorId","correlacaoId")
    REFERENCES "ParcelaExportacaoClinica"(id,"clinicaId","autorUsuarioId","correlacaoId") ON DELETE RESTRICT
);
CREATE FUNCTION conferir_parcela_exportacao_clinica() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE s "SolicitacaoTitular"; a "AprovacaoClinicaAutor"; especialidade_clinica text;
BEGIN
  IF current_setting('transaction_isolation')<>'serializable' THEN
    RAISE EXCEPTION 'Parcela exige serializable' USING ERRCODE='42501';
  END IF;
  SELECT * INTO s FROM "SolicitacaoTitular" WHERE id=NEW."solicitacaoId";
  SELECT * INTO a FROM "AprovacaoClinicaAutor"
    WHERE "solicitacaoId"=s.id AND "clinicaId"=s."clinicaId"
      AND "autorUsuarioId"=NEW."autorUsuarioId" AND "autorProfissionalId"=NEW."autorProfissionalId"
      AND recurso=NEW.recurso ORDER BY ordem DESC LIMIT 1;
  IF s.id IS NULL OR s."clinicaId"<>NEW."clinicaId" OR s."pacienteId"<>NEW."pacienteId"
    OR s.versao<>NEW."solicitacaoVersao" OR s.tipo NOT IN ('acesso','exportacao')
    OR s.estado NOT IN ('em_analise','aguardando_parecer')
    OR s."identidadeReferencia" IS NULL OR length(btrim(s."identidadeReferencia"))=0
    OR a.id IS DISTINCT FROM NEW."aprovacaoId" OR a.acao IS DISTINCT FROM 'aprovar'
    OR a."solicitacaoVersao" IS DISTINCT FROM s.versao OR a."pacienteId" IS DISTINCT FROM s."pacienteId"
    OR a."identidadeHash" IS DISTINCT FROM encode(sha256(convert_to(to_json(s."identidadeReferencia")::text,'UTF8')),'hex')
    OR a.hash IS DISTINCT FROM NEW."aprovacaoHash" OR a."fontesHash" IS DISTINCT FROM NEW."fontesHash" THEN
    RAISE EXCEPTION 'Parcela sem aprovacao propria vigente' USING ERRCODE='42501';
  END IF;
  IF NOT EXISTS(SELECT 1 FROM "AuditoriaAprovacaoClinica" t WHERE t."eventoId"=a.id
    AND t."clinicaId"=a."clinicaId" AND t."autorUsuarioId"=a."autorUsuarioId" AND t.hash=a.hash) THEN
    RAISE EXCEPTION 'Aprovacao sem trilha' USING ERRCODE='42501';
  END IF;
  especialidade_clinica=CASE NEW.recurso WHEN 'registroPsicologico' THEN 'psicologia' ELSE 'fisioterapia' END;
  IF NOT EXISTS (
    SELECT 1 FROM "Usuario" u JOIN "Clinica" c ON c.id=u."clinicaId"
    JOIN "Profissional" p ON p."usuarioId"=u.id AND p."clinicaId"=u."clinicaId"
    JOIN "HabilitacaoProfissional" h ON h."profissionalId"=p.id
    JOIN "UsuarioPerfil" up ON up."usuarioId"=u.id JOIN "Perfil" perfil ON perfil.id=up."perfilId"
    JOIN "Paciente" paciente ON paciente.id=NEW."pacienteId" AND paciente."clinicaId"=c.id
    JOIN "VinculoAssistencial" v ON v."pacienteId"=paciente.id AND v."clinicaId"=c.id AND v."profissionalId"=p.id
    WHERE u.id=NEW."autorUsuarioId" AND u."clinicaId"=NEW."clinicaId" AND u.ativo
      AND u."desativadoEm" IS NULL AND c.ativa AND p.id=NEW."autorProfissionalId" AND p.ativo
      AND h.ativo AND h.especialidade::text=especialidade_clinica
      AND ((h.conselho='CRP' AND perfil.codigo='psicologo' AND especialidade_clinica='psicologia')
        OR (h.conselho='CREFITO' AND perfil.codigo='fisioterapeuta' AND especialidade_clinica='fisioterapia'))
      AND v.ativo AND v.finalidade='assistencia' AND v."iniciaEm"<=clock_timestamp()
      AND (v."encerraEm" IS NULL OR v."encerraEm">clock_timestamp())
  ) THEN RAISE EXCEPTION 'Parcela fora do contexto profissional' USING ERRCODE='42501'; END IF;
  IF NOT (NEW."conteudoCifrado" ?& ARRAY['v','alg','keyId','nonce','tag','cifra'])
    OR (SELECT count(*) FROM jsonb_object_keys(NEW."conteudoCifrado"))<>6
    OR NEW."conteudoCifrado"->>'alg' IS DISTINCT FROM 'A256GCM'
    OR NEW."conteudoCifrado"->>'v' IS DISTINCT FROM '1'
    OR NOT EXISTS(SELECT 1 FROM "NonceClinico" n WHERE n."keyId"=NEW."conteudoCifrado"->>'keyId'
      AND n.nonce=NEW."conteudoCifrado"->>'nonce') THEN
    RAISE EXCEPTION 'Parcela sem envelope/reserva' USING ERRCODE='42501';
  END IF;
  NEW."criadoEm"=clock_timestamp();
  NEW."expiraEm"=NEW."criadoEm"+make_interval(mins=>NEW."ttlMinutos");
  RETURN NEW;
END $$;
CREATE TRIGGER "ParcelaExportacaoClinica_contexto" BEFORE INSERT ON "ParcelaExportacaoClinica"
  FOR EACH ROW EXECUTE FUNCTION conferir_parcela_exportacao_clinica();
CREATE FUNCTION auditar_parcela_exportacao_clinica() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS(SELECT 1 FROM "EventoParcelaExportacaoClinica" e
    WHERE e."parcelaId"=NEW.id AND e."clinicaId"=NEW."clinicaId" AND e."atorId"=NEW."autorUsuarioId"
      AND e."correlacaoId"=NEW."correlacaoId" AND e.xmin=(pg_current_xact_id()::text)::xid)
    OR (SELECT count(DISTINCT e."registroId") FROM "EventoAuditoria" e
      WHERE e."clinicaId"=NEW."clinicaId" AND e."atorId"=NEW."autorUsuarioId" AND e.recurso=NEW.recurso
        AND e.acao='exportar' AND e."correlacaoId"=NEW."correlacaoId"
        AND e.xmin=(pg_current_xact_id()::text)::xid)<>NEW."quantidadeFontes"
  THEN RAISE EXCEPTION 'Parcela sem trilha correlacionada' USING ERRCODE='42501'; END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER "ParcelaExportacaoClinica_auditoria" AFTER INSERT ON "ParcelaExportacaoClinica"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION auditar_parcela_exportacao_clinica();
CREATE FUNCTION preservar_parcela_exportacao_clinica() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'Parcela/trilha imutavel' USING ERRCODE='42501'; END $$;
CREATE TRIGGER "ParcelaExportacaoClinica_imutavel" BEFORE UPDATE OR DELETE OR TRUNCATE ON "ParcelaExportacaoClinica"
  FOR EACH STATEMENT EXECUTE FUNCTION preservar_parcela_exportacao_clinica();
CREATE TRIGGER "EventoParcelaExportacaoClinica_imutavel" BEFORE UPDATE OR DELETE OR TRUNCATE ON "EventoParcelaExportacaoClinica"
  FOR EACH STATEMENT EXECUTE FUNCTION preservar_parcela_exportacao_clinica();
REVOKE ALL ON "ParcelaExportacaoClinica","EventoParcelaExportacaoClinica" FROM PUBLIC;
