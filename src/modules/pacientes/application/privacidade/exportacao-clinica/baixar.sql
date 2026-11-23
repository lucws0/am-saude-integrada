-- ADICIONAL SEPARADO PARA MAIN: aplicar após 20261114000200_exportacao_clinica_autor.
-- Sem alteração de tabela/trigger central ou da parcela imutável. Sem rota/download admin.
CREATE TABLE "BaixaParcelaExportacaoClinica" (
  "parcelaId" uuid PRIMARY KEY,
  "clinicaId" uuid NOT NULL,
  "atorId" uuid NOT NULL,
  "autorProfissionalId" uuid NOT NULL REFERENCES "Profissional"(id) ON DELETE RESTRICT,
  "preparacaoCorrelacaoId" uuid NOT NULL,
  "correlacaoId" uuid NOT NULL UNIQUE,
  "baixadoEm" timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY ("parcelaId","clinicaId","atorId","preparacaoCorrelacaoId")
    REFERENCES "ParcelaExportacaoClinica"(id,"clinicaId","autorUsuarioId","correlacaoId") ON DELETE RESTRICT,
  UNIQUE ("parcelaId","clinicaId","atorId","correlacaoId")
);
CREATE TABLE "AuditoriaBaixaParcelaClinica" (
  "parcelaId" uuid PRIMARY KEY,
  "clinicaId" uuid NOT NULL,
  "atorId" uuid NOT NULL,
  "correlacaoId" uuid NOT NULL UNIQUE,
  "criadoEm" timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY ("parcelaId","clinicaId","atorId","correlacaoId")
    REFERENCES "BaixaParcelaExportacaoClinica"("parcelaId","clinicaId","atorId","correlacaoId") ON DELETE RESTRICT
);
CREATE FUNCTION contexto_baixa_parcela_clinica(parcela_id uuid,clinica_id uuid,ator_id uuid,profissional_id uuid)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE p "ParcelaExportacaoClinica"; s "SolicitacaoTitular"; a "AprovacaoClinicaAutor"; especialidade_clinica text;
BEGIN
  IF current_setting('transaction_isolation')<>'serializable' THEN
    RAISE EXCEPTION 'Baixa exige serializable' USING ERRCODE='42501';
  END IF;
  SELECT * INTO p FROM "ParcelaExportacaoClinica" WHERE id=parcela_id AND "clinicaId"=clinica_id
    AND "autorUsuarioId"=ator_id AND "autorProfissionalId"=profissional_id;
  IF p.id IS NULL THEN RAISE EXCEPTION 'Baixa fora do autor' USING ERRCODE='42501'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(clinica_id::text||':'||p."pacienteId"::text,120005));
  SELECT * INTO s FROM "SolicitacaoTitular" WHERE id=p."solicitacaoId" FOR UPDATE;
  PERFORM 1 FROM "ParcelaExportacaoClinica" WHERE id=parcela_id FOR UPDATE;
  SELECT * INTO a FROM "AprovacaoClinicaAutor" x WHERE x."clinicaId"=clinica_id AND x."solicitacaoId"=s.id
    AND x."autorUsuarioId"=ator_id AND x."autorProfissionalId"=profissional_id AND x.recurso=p.recurso
    ORDER BY x.ordem DESC LIMIT 1 FOR SHARE;
  IF p."expiraEm"<=clock_timestamp() OR s.id IS NULL OR s."clinicaId"<>clinica_id OR s."pacienteId"<>p."pacienteId"
    OR s.versao<>p."solicitacaoVersao" OR s.tipo NOT IN ('acesso','exportacao')
    OR s.estado NOT IN ('em_analise','aguardando_parecer')
    OR s."identidadeReferencia" IS NULL OR length(btrim(s."identidadeReferencia"))=0
    OR a.id IS DISTINCT FROM p."aprovacaoId" OR a.acao IS DISTINCT FROM 'aprovar'
    OR a."solicitacaoVersao" IS DISTINCT FROM s.versao OR a."pacienteId" IS DISTINCT FROM p."pacienteId"
    OR a."identidadeHash" IS DISTINCT FROM encode(sha256(convert_to(to_json(s."identidadeReferencia")::text,'UTF8')),'hex')
    OR a.hash IS DISTINCT FROM p."aprovacaoHash" OR a."fontesHash" IS DISTINCT FROM p."fontesHash"
  THEN RAISE EXCEPTION 'Baixa sem parcela/aprovacao vigente' USING ERRCODE='42501'; END IF;
  IF NOT EXISTS(SELECT 1 FROM "AuditoriaAprovacaoClinica" t WHERE t."eventoId"=a.id
    AND t."clinicaId"=clinica_id AND t."autorUsuarioId"=ator_id AND t.hash=a.hash)
    OR NOT EXISTS(SELECT 1 FROM "EventoParcelaExportacaoClinica" e WHERE e."parcelaId"=p.id
      AND e."clinicaId"=clinica_id AND e."atorId"=ator_id AND e."correlacaoId"=p."correlacaoId" AND e.acao='preparar')
  THEN RAISE EXCEPTION 'Baixa sem trilha de preparacao/aprovacao' USING ERRCODE='42501'; END IF;
  especialidade_clinica=CASE p.recurso WHEN 'registroPsicologico' THEN 'psicologia' ELSE 'fisioterapia' END;
  IF NOT EXISTS (
    SELECT 1 FROM "Usuario" u JOIN "Clinica" c ON c.id=u."clinicaId"
    JOIN "Profissional" prof ON prof."usuarioId"=u.id AND prof."clinicaId"=u."clinicaId"
    JOIN "HabilitacaoProfissional" h ON h."profissionalId"=prof.id
    JOIN "UsuarioPerfil" up ON up."usuarioId"=u.id JOIN "Perfil" perfil ON perfil.id=up."perfilId"
    JOIN "Paciente" paciente ON paciente.id=p."pacienteId" AND paciente."clinicaId"=c.id
    JOIN "VinculoAssistencial" v ON v."pacienteId"=paciente.id AND v."clinicaId"=c.id AND v."profissionalId"=prof.id
    WHERE u.id=ator_id AND u."clinicaId"=clinica_id AND u.ativo
      AND u."desativadoEm" IS NULL AND c.ativa AND prof.id=profissional_id AND prof.ativo
      AND h.ativo AND h.especialidade::text=especialidade_clinica
      AND ((h.conselho='CRP' AND perfil.codigo='psicologo' AND especialidade_clinica='psicologia')
        OR (h.conselho='CREFITO' AND perfil.codigo='fisioterapeuta' AND especialidade_clinica='fisioterapia'))
      AND v.ativo AND v.finalidade='assistencia' AND v."iniciaEm"<=clock_timestamp()
      AND (v."encerraEm" IS NULL OR v."encerraEm">clock_timestamp())
  ) THEN RAISE EXCEPTION 'Baixa fora do contexto profissional' USING ERRCODE='42501'; END IF;

END $$;
CREATE FUNCTION conferir_baixa_parcela_clinica() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM contexto_baixa_parcela_clinica(NEW."parcelaId",NEW."clinicaId",NEW."atorId",NEW."autorProfissionalId");
  NEW."baixadoEm"=clock_timestamp();
  RETURN NEW;
END $$;
CREATE TRIGGER "BaixaParcelaExportacaoClinica_contexto" BEFORE INSERT ON "BaixaParcelaExportacaoClinica"
  FOR EACH ROW EXECUTE FUNCTION conferir_baixa_parcela_clinica();
CREATE FUNCTION auditar_baixa_parcela_clinica() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE p "ParcelaExportacaoClinica";
BEGIN
  -- Revalida também no commit: expiração real ou revogação na própria transação impede liberação.
  PERFORM contexto_baixa_parcela_clinica(NEW."parcelaId",NEW."clinicaId",NEW."atorId",NEW."autorProfissionalId");
  SELECT * INTO p FROM "ParcelaExportacaoClinica" WHERE id=NEW."parcelaId";
  IF NOT EXISTS(SELECT 1 FROM "AuditoriaBaixaParcelaClinica" t WHERE t."parcelaId"=p.id
    AND t."clinicaId"=NEW."clinicaId" AND t."atorId"=NEW."atorId" AND t."correlacaoId"=NEW."correlacaoId"
    AND t.xmin=(pg_current_xact_id()::text)::xid)
    OR (SELECT count(DISTINCT e."registroId") FROM "EventoAuditoria" e WHERE e."clinicaId"=NEW."clinicaId"
      AND e."atorId"=NEW."atorId" AND e.recurso=p.recurso AND e.acao='exportar' AND e."correlacaoId"=NEW."correlacaoId"
      AND e.xmin=(pg_current_xact_id()::text)::xid)<>p."quantidadeFontes"
    OR EXISTS(SELECT 1 FROM "EventoAuditoria" e WHERE e."clinicaId"=NEW."clinicaId" AND e."atorId"=NEW."atorId"
      AND e.recurso=p.recurso AND e.acao='exportar' AND e."correlacaoId"=NEW."correlacaoId"
      AND e.xmin=(pg_current_xact_id()::text)::xid AND NOT EXISTS(
        SELECT 1 FROM "RegistroPsicologico" r WHERE p.recurso='registroPsicologico' AND r.id=e."registroId"
          AND r."clinicaId"=NEW."clinicaId" AND r."pacienteId"=p."pacienteId"
          AND r."autorUsuarioId"=NEW."atorId" AND r."autorProfissionalId"=NEW."autorProfissionalId"
        UNION ALL
        SELECT 1 FROM "RegistroFisioterapia" r WHERE p.recurso='fisioterapia' AND r.id=e."registroId"
          AND r."clinicaId"=NEW."clinicaId" AND r."pacienteId"=p."pacienteId"
          AND r."autorUsuarioId"=NEW."atorId" AND r."autorProfissionalId"=NEW."autorProfissionalId"))
  THEN RAISE EXCEPTION 'Baixa sem auditoria atomica' USING ERRCODE='42501'; END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER "BaixaParcelaExportacaoClinica_auditoria" AFTER INSERT ON "BaixaParcelaExportacaoClinica"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION auditar_baixa_parcela_clinica();
CREATE FUNCTION preservar_baixa_parcela_clinica() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'Baixa/auditoria append-only' USING ERRCODE='42501'; END $$;
CREATE TRIGGER "BaixaParcelaExportacaoClinica_imutavel" BEFORE UPDATE OR DELETE OR TRUNCATE ON "BaixaParcelaExportacaoClinica"
  FOR EACH STATEMENT EXECUTE FUNCTION preservar_baixa_parcela_clinica();
CREATE TRIGGER "AuditoriaBaixaParcelaClinica_imutavel" BEFORE UPDATE OR DELETE OR TRUNCATE ON "AuditoriaBaixaParcelaClinica"
  FOR EACH STATEMENT EXECUTE FUNCTION preservar_baixa_parcela_clinica();
REVOKE ALL ON "BaixaParcelaExportacaoClinica","AuditoriaBaixaParcelaClinica" FROM PUBLIC;
REVOKE ALL ON FUNCTION contexto_baixa_parcela_clinica(uuid,uuid,uuid,uuid) FROM PUBLIC;
-- Main define grants mínimos para backend clínico. Nenhum SELECT/grant para admin/relatórios.
-- SQL não abre GCM nem reconstitui hash de plaintext: o caso de uso confere fonte e payload reais.
