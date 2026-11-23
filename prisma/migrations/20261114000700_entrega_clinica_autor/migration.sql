-- Registro explícito de entrega autorizada ao titular. Sem conteúdo clínico, hashes ou mensagens automáticas.
CREATE TABLE "EntregaClinicaAutor" (
  "parcelaId" uuid PRIMARY KEY,
  "clinicaId" uuid NOT NULL,
  "atorId" uuid NOT NULL,
  "autorProfissionalId" uuid NOT NULL REFERENCES "Profissional"(id) ON DELETE RESTRICT,
  "baixaCorrelacaoId" uuid NOT NULL,
  "correlacaoId" uuid NOT NULL UNIQUE,
  "entregueEm" timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY ("parcelaId","clinicaId","atorId","baixaCorrelacaoId")
    REFERENCES "BaixaParcelaExportacaoClinica"("parcelaId","clinicaId","atorId","correlacaoId") ON DELETE RESTRICT,
  UNIQUE ("parcelaId","clinicaId","atorId","correlacaoId")
);
CREATE TABLE "AuditoriaEntregaClinicaAutor" (
  "parcelaId" uuid PRIMARY KEY,
  "clinicaId" uuid NOT NULL,
  "atorId" uuid NOT NULL,
  "correlacaoId" uuid NOT NULL UNIQUE,
  "criadoEm" timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY ("parcelaId","clinicaId","atorId","correlacaoId")
    REFERENCES "EntregaClinicaAutor"("parcelaId","clinicaId","atorId","correlacaoId") ON DELETE RESTRICT
);
CREATE FUNCTION contexto_entrega_clinica_autor(parcela_id uuid,clinica_id uuid,ator_id uuid,profissional_id uuid,baixa_correlacao_id uuid)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE b "BaixaParcelaExportacaoClinica";
BEGIN
  IF current_setting('transaction_isolation')<>'serializable' THEN
    RAISE EXCEPTION 'Entrega exige serializable' USING ERRCODE='42501';
  END IF;
  SELECT * INTO b FROM "BaixaParcelaExportacaoClinica"
    WHERE "parcelaId"=parcela_id AND "clinicaId"=clinica_id AND "atorId"=ator_id
      AND "correlacaoId"=baixa_correlacao_id FOR UPDATE;
  IF b."parcelaId" IS NULL OR b."autorProfissionalId" IS DISTINCT FROM profissional_id THEN
    RAISE EXCEPTION 'Entrega sem baixa propria' USING ERRCODE='42501';
  END IF;
  -- Revalida pedido, identidade, aprovacao, vinculo e TTL no mesmo snapshot da baixa.
  PERFORM contexto_baixa_parcela_clinica(parcela_id,clinica_id,ator_id,profissional_id);
  IF NOT EXISTS(SELECT 1 FROM "AuditoriaBaixaParcelaClinica" t WHERE t."parcelaId"=parcela_id
    AND t."clinicaId"=clinica_id AND t."atorId"=ator_id AND t."correlacaoId"=baixa_correlacao_id) THEN
    RAISE EXCEPTION 'Entrega sem auditoria de baixa' USING ERRCODE='42501';
  END IF;
END $$;
CREATE FUNCTION conferir_entrega_clinica_autor() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM contexto_entrega_clinica_autor(NEW."parcelaId",NEW."clinicaId",NEW."atorId",NEW."autorProfissionalId",NEW."baixaCorrelacaoId");
  NEW."entregueEm"=clock_timestamp();
  RETURN NEW;
END $$;
CREATE TRIGGER "EntregaClinicaAutor_contexto" BEFORE INSERT ON "EntregaClinicaAutor"
  FOR EACH ROW EXECUTE FUNCTION conferir_entrega_clinica_autor();
CREATE FUNCTION auditar_entrega_clinica_autor() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  -- Revalida no commit: revogacao, expiracao ou auditoria ausente impedem o registro.
  PERFORM contexto_entrega_clinica_autor(NEW."parcelaId",NEW."clinicaId",NEW."atorId",NEW."autorProfissionalId",NEW."baixaCorrelacaoId");
  IF NOT EXISTS(SELECT 1 FROM "AuditoriaEntregaClinicaAutor" t WHERE t."parcelaId"=NEW."parcelaId"
    AND t."clinicaId"=NEW."clinicaId" AND t."atorId"=NEW."atorId" AND t."correlacaoId"=NEW."correlacaoId"
    AND t.xmin=(pg_current_xact_id()::text)::xid) THEN
    RAISE EXCEPTION 'Entrega sem auditoria atomica' USING ERRCODE='42501';
  END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER "EntregaClinicaAutor_auditoria" AFTER INSERT ON "EntregaClinicaAutor"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION auditar_entrega_clinica_autor();
CREATE FUNCTION preservar_entrega_clinica_autor() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'Entrega/auditoria append-only' USING ERRCODE='42501'; END $$;
CREATE TRIGGER "EntregaClinicaAutor_imutavel" BEFORE UPDATE OR DELETE OR TRUNCATE ON "EntregaClinicaAutor"
  FOR EACH STATEMENT EXECUTE FUNCTION preservar_entrega_clinica_autor();
CREATE TRIGGER "AuditoriaEntregaClinicaAutor_imutavel" BEFORE UPDATE OR DELETE OR TRUNCATE ON "AuditoriaEntregaClinicaAutor"
  FOR EACH STATEMENT EXECUTE FUNCTION preservar_entrega_clinica_autor();
REVOKE ALL ON "EntregaClinicaAutor","AuditoriaEntregaClinicaAutor" FROM PUBLIC;
REVOKE ALL ON FUNCTION contexto_entrega_clinica_autor(uuid,uuid,uuid,uuid,uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION conferir_entrega_clinica_autor() FROM PUBLIC;
REVOKE ALL ON FUNCTION auditar_entrega_clinica_autor() FROM PUBLIC;
REVOKE ALL ON FUNCTION preservar_entrega_clinica_autor() FROM PUBLIC;
