-- Integração central 13/11/2026: sem ativação operacional ou efeito monetário.
-- Proposta da migration reservada 20261113000400. Aplicação somente pelo main.
CREATE TABLE "EventoLiberacaoRecibo" (
  id uuid PRIMARY KEY,
  "clinicaId" uuid NOT NULL REFERENCES "Clinica"(id),
  "propostaId" uuid NOT NULL,
  sequencia integer NOT NULL CHECK (sequencia BETWEEN 1 AND 500),
  "atorId" uuid NOT NULL REFERENCES "Usuario"(id),
  "chavePedido" uuid NOT NULL,
  "pedidoHash" text NOT NULL CHECK ("pedidoHash" ~ '^[a-f0-9]{64}$'),
  comando jsonb NOT NULL CHECK (jsonb_typeof(comando) = 'object'),
  "criadoEm" timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE ("clinicaId", "chavePedido"),
  UNIQUE ("clinicaId", "propostaId", sequencia)
);
CREATE UNIQUE INDEX "EventoLiberacaoRecibo_modelo_versao" ON "EventoLiberacaoRecibo"
  ("clinicaId", (comando->'proposta'->>'modeloId'), (comando->'proposta'->>'versaoModelo'))
  WHERE comando->>'acao' = 'preparar';
CREATE FUNCTION validar_evento_liberacao_recibo() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE anterior "EventoLiberacaoRecibo"; acao text; estado text; chaves text[];
BEGIN
  IF TG_OP <> 'INSERT' THEN RAISE EXCEPTION 'Histórico de liberação imutável'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('recebiveis:' || NEW."clinicaId"::text,0));
  IF NOT EXISTS (SELECT 1 FROM "Usuario" u JOIN "Clinica" c ON c.id=u."clinicaId"
    JOIN "UsuarioPerfil" up ON up."usuarioId"=u.id JOIN "Perfil" p ON p.id=up."perfilId"
    WHERE u.id=NEW."atorId" AND u."clinicaId"=NEW."clinicaId" AND u.ativo
    AND u."desativadoEm" IS NULL AND c.ativa AND p.codigo='admin') THEN
    RAISE EXCEPTION 'Administrador atual obrigatório';
  END IF;
  IF NEW.comando->>'propostaId' IS DISTINCT FROM NEW."propostaId"::text OR
     NEW.comando->>'chavePedido' IS DISTINCT FROM NEW."chavePedido"::text THEN
    RAISE EXCEPTION 'Identidade divergente';
  END IF;
  acao := NEW.comando->>'acao';
  IF acao IS NULL OR acao NOT IN ('preparar','analisar','evidencia','revisar','vigencia','revogar') THEN
    RAISE EXCEPTION 'Ação não suportada';
  END IF;
  chaves := ARRAY['acao','chavePedido','propostaId'] || CASE acao
    WHEN 'preparar' THEN ARRAY['proposta']
    WHEN 'analisar' THEN ARRAY['sequenciaEsperada']
    WHEN 'evidencia' THEN ARRAY['sequenciaEsperada','decisao','evidencia']
    WHEN 'revisar' THEN ARRAY['sequenciaEsperada','resultado','evidencia']
    WHEN 'vigencia' THEN ARRAY['sequenciaEsperada','inicio','fim']
    WHEN 'revogar' THEN ARRAY['sequenciaEsperada','evidencia'] END;
  IF NEW.comando - chaves <> '{}'::jsonb OR NOT (NEW.comando ?& chaves) THEN
    RAISE EXCEPTION 'Contrato de evento estrito obrigatório';
  END IF;
  SELECT * INTO anterior FROM "EventoLiberacaoRecibo" WHERE "clinicaId"=NEW."clinicaId"
    AND "propostaId"=NEW."propostaId" ORDER BY sequencia DESC LIMIT 1;
  IF NEW.sequencia <> COALESCE(anterior.sequencia,0)+1 THEN RAISE EXCEPTION 'Sequência divergente'; END IF;
  IF acao='preparar' THEN
    IF anterior.id IS NOT NULL OR
      NEW.comando->'proposta'->>'finalidade' IS DISTINCT FROM 'proposta_documental' OR
      NEW.comando->'proposta'->>'fonte' IS DISTINCT FROM 'pagamento_alocado' OR
      COALESCE(NEW.comando->'proposta'->>'modeloId','') !~ '^[a-z0-9][a-z0-9._-]{0,99}$' OR
      COALESCE(NEW.comando->'proposta'->>'versaoModelo','') !~ '^[1-9][0-9]{0,5}$' OR
      COALESCE(NEW.comando->'proposta'->>'formatoOriginal','') !~ '^[1-9][0-9]{0,5}$' OR
      COALESCE(NEW.comando->'proposta'->>'versaoRenderizador','') !~ '^[1-9][0-9]{0,5}$' OR
      COALESCE(NEW.comando->'proposta'->'contratoProposto'->>'referencia','') !~ '^privado:[A-Za-z0-9_-]{1,120}$' OR
      COALESCE(NEW.comando->'proposta'->'contratoProposto'->>'sha256','') !~ '^[a-f0-9]{64}$' THEN
      RAISE EXCEPTION 'Proposta inválida';
    END IF;
    IF (NEW.comando->'proposta') - ARRAY['modeloId','versaoModelo','formatoOriginal','versaoRenderizador','fonte','finalidade','contratoProposto'] <> '{}'::jsonb OR
      (NEW.comando->'proposta'->>'versaoModelo')::integer > 100000 OR
      (NEW.comando->'proposta'->>'formatoOriginal')::integer > 100000 OR
      (NEW.comando->'proposta'->>'versaoRenderizador')::integer > 100000 THEN
      RAISE EXCEPTION 'Contrato de proposta estrito obrigatório';
    END IF;
  ELSE
    IF anterior.id IS NULL OR (NEW.comando->>'sequenciaEsperada')::integer IS DISTINCT FROM anterior.sequencia THEN
      RAISE EXCEPTION 'Versão desatualizada';
    END IF;
    SELECT CASE comando->>'acao' WHEN 'preparar' THEN 'preparado' WHEN 'analisar' THEN 'em_analise'
      WHEN 'revisar' THEN comando->>'resultado' WHEN 'vigencia' THEN 'vigencia_tecnica'
      WHEN 'revogar' THEN 'revogado' END INTO estado
      FROM "EventoLiberacaoRecibo" WHERE "clinicaId"=NEW."clinicaId" AND "propostaId"=NEW."propostaId"
      AND comando->>'acao'<>'evidencia' ORDER BY sequencia DESC LIMIT 1;
    IF (acao='analisar' AND estado<>'preparado') OR
       (acao IN ('evidencia','revisar') AND estado<>'em_analise') OR
       (acao='vigencia' AND estado<>'aprovado_tecnicamente') OR
       (acao='revogar' AND estado NOT IN ('preparado','em_analise','aprovado_tecnicamente','vigencia_tecnica')) THEN
      RAISE EXCEPTION 'Transição não permitida';
    END IF;
  END IF;
  IF acao='revisar' AND COALESCE(NEW.comando->>'resultado','') NOT IN ('aprovado_tecnicamente','rejeitado') THEN
    RAISE EXCEPTION 'Revisão técnica inválida';
  END IF;
  IF acao='evidencia' AND COALESCE(NEW.comando->>'decisao','') NOT IN ('D15','D16') THEN
    RAISE EXCEPTION 'Decisão inválida';
  END IF;
  IF acao IN ('evidencia','revisar','revogar') AND (
    COALESCE(NEW.comando->'evidencia'->>'referencia','') !~ '^privado:[A-Za-z0-9_-]{1,120}$' OR
    COALESCE(NEW.comando->'evidencia'->>'sha256','') !~ '^[a-f0-9]{64}$') THEN
    RAISE EXCEPTION 'Referência privada e hash obrigatórios';
  END IF;
  IF acao='vigencia' AND (NEW.comando->>'inicio' IS NULL OR NEW.comando->>'fim' IS NULL OR
    (NEW.comando->>'fim')::timestamptz <= (NEW.comando->>'inicio')::timestamptz) THEN
    RAISE EXCEPTION 'Vigência inválida';
  END IF;
  -- Não aceita indicadores de autorização, mesmo em escrita SQL direta.
  IF NEW.comando ?| ARRAY['emissaoAutorizada','coberturaFiscal','aprovado','parecerAprovado'] THEN
    RAISE EXCEPTION 'Autorização documental não implementada';
  END IF;
  NEW."criadoEm" := clock_timestamp();
  RETURN NEW;
END $$;
CREATE TRIGGER "EventoLiberacaoRecibo_guard" BEFORE INSERT OR UPDATE OR DELETE ON "EventoLiberacaoRecibo"
  FOR EACH ROW EXECUTE FUNCTION validar_evento_liberacao_recibo();
-- TRUNCATE é reservado ao harness proprietário; a role de aplicação não deve ter esse privilégio.
