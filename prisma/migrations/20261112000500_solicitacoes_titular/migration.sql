-- Fluxo administrativo segregado; não autoriza exclusão ou leitura clínica.
CREATE TABLE "SolicitacaoTitular" (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), "clinicaId" uuid NOT NULL REFERENCES "Clinica"(id) ON DELETE RESTRICT,
 "pacienteId" uuid NOT NULL REFERENCES "Paciente"(id) ON DELETE RESTRICT,
 tipo varchar(20) NOT NULL CHECK(tipo IN ('acesso','exportacao','correcao','restricao','anonimizacao','exclusao')),
 estado varchar(32) NOT NULL DEFAULT 'recebida' CHECK(estado IN ('recebida','em_analise','aguardando_parecer','pronta_para_entrega','entregue','indeferida','cancelada')),
 versao integer NOT NULL DEFAULT 1 CHECK(versao>0), "identidadeReferencia" varchar(160),
 "ultimoComandoId" uuid NOT NULL,"autorId" uuid NOT NULL REFERENCES "Usuario"(id) ON DELETE RESTRICT,
 "criadoEm" timestamptz NOT NULL DEFAULT clock_timestamp(),"atualizadoEm" timestamptz NOT NULL DEFAULT clock_timestamp(),
 CHECK("identidadeReferencia" IS NULL OR length(btrim("identidadeReferencia")) BETWEEN 1 AND 160)
);
CREATE INDEX "SolicitacaoTitular_clinicaId_criadoEm_id_idx" ON "SolicitacaoTitular"("clinicaId","criadoEm",id);
CREATE TABLE "ComandoTitular" (
 id uuid PRIMARY KEY,"clinicaId" uuid NOT NULL REFERENCES "Clinica"(id) ON DELETE RESTRICT,
 "solicitacaoId" uuid NOT NULL REFERENCES "SolicitacaoTitular"(id) ON DELETE RESTRICT,
 "atorId" uuid NOT NULL REFERENCES "Usuario"(id) ON DELETE RESTRICT,"chavePedido" uuid NOT NULL,
 "pedidoHash" char(64) NOT NULL CHECK("pedidoHash" ~ '^[a-f0-9]{64}$'), acao varchar(32) NOT NULL,resultado jsonb NOT NULL,
 "criadoEm" timestamptz NOT NULL DEFAULT clock_timestamp(), UNIQUE("clinicaId","atorId","chavePedido")
);
ALTER TABLE "SolicitacaoTitular" ADD CONSTRAINT "SolicitacaoTitular_ultimoComandoId_fkey" FOREIGN KEY("ultimoComandoId") REFERENCES "ComandoTitular"(id) ON DELETE RESTRICT DEFERRABLE INITIALLY DEFERRED;
CREATE TABLE "EventoSolicitacaoTitular" (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),"clinicaId" uuid NOT NULL REFERENCES "Clinica"(id) ON DELETE RESTRICT,
 "solicitacaoId" uuid NOT NULL REFERENCES "SolicitacaoTitular"(id) ON DELETE RESTRICT,
 "comandoId" uuid NOT NULL UNIQUE REFERENCES "ComandoTitular"(id) ON DELETE RESTRICT DEFERRABLE INITIALLY DEFERRED,
 "atorId" uuid NOT NULL REFERENCES "Usuario"(id) ON DELETE RESTRICT,acao varchar(32) NOT NULL,versao integer NOT NULL CHECK(versao>0),
 "criadoEm" timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX "EventoSolicitacaoTitular_clinicaId_solicitacaoId_criadoEm_idx" ON "EventoSolicitacaoTitular"("clinicaId","solicitacaoId","criadoEm");
CREATE TABLE "AnaliseRetencaoCategoria" (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),"clinicaId" uuid NOT NULL REFERENCES "Clinica"(id) ON DELETE RESTRICT,
 "solicitacaoId" uuid NOT NULL REFERENCES "SolicitacaoTitular"(id) ON DELETE RESTRICT,"comandoId" uuid NOT NULL UNIQUE REFERENCES "ComandoTitular"(id) ON DELETE RESTRICT DEFERRABLE INITIALLY DEFERRED,
 categoria varchar(24) NOT NULL CHECK(categoria IN ('cadastro','contatos','representacao','clinico','nota_privada','financeiro','anexos','backups')),
 decisao varchar(20) NOT NULL CHECK(decisao IN ('pendente','conservar','elegivel','nao_aplicavel')),
 "exportacaoAprovada" boolean NOT NULL DEFAULT false,"politicaReferencia" varchar(160) NOT NULL CHECK(length(btrim("politicaReferencia"))>0),
 "fundamentoReferencia" varchar(160) NOT NULL CHECK(length(btrim("fundamentoReferencia"))>0),"criadoEm" timestamptz NOT NULL DEFAULT clock_timestamp(),
 CHECK(NOT "exportacaoAprovada" OR (categoria IN ('cadastro','contatos','representacao') AND decisao IN ('conservar','elegivel')))
);
CREATE TABLE "BloqueioLegalTitular" (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),"clinicaId" uuid NOT NULL REFERENCES "Clinica"(id) ON DELETE RESTRICT,
 "pacienteId" uuid NOT NULL REFERENCES "Paciente"(id) ON DELETE RESTRICT,"solicitacaoId" uuid NOT NULL REFERENCES "SolicitacaoTitular"(id) ON DELETE RESTRICT,
 "comandoId" uuid NOT NULL UNIQUE REFERENCES "ComandoTitular"(id) ON DELETE RESTRICT DEFERRABLE INITIALLY DEFERRED,
 categoria varchar(24) NOT NULL CHECK(categoria IN ('todas','cadastro','contatos','representacao','clinico','nota_privada','financeiro','anexos','backups')),
 versao integer NOT NULL CHECK(versao>0),estado varchar(12) NOT NULL CHECK(estado IN ('ativo','revogado')),
 "fundamentoReferencia" varchar(160) NOT NULL CHECK(length(btrim("fundamentoReferencia"))>0),"criadoEm" timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE("clinicaId","pacienteId",categoria,versao)
);
CREATE TABLE "ExportacaoTitular" (
 id uuid PRIMARY KEY,"clinicaId" uuid NOT NULL REFERENCES "Clinica"(id) ON DELETE RESTRICT,
 "solicitacaoId" uuid NOT NULL REFERENCES "SolicitacaoTitular"(id) ON DELETE RESTRICT,"comandoId" uuid NOT NULL UNIQUE REFERENCES "ComandoTitular"(id) ON DELETE RESTRICT DEFERRABLE INITIALLY DEFERRED,
 "destinatarioUsuarioId" uuid NOT NULL REFERENCES "Usuario"(id) ON DELETE RESTRICT,"solicitacaoVersao" integer NOT NULL CHECK("solicitacaoVersao">0),
 categorias jsonb NOT NULL CHECK(jsonb_typeof(categorias)='array'),"conteudoCifrado" jsonb NOT NULL CHECK("conteudoCifrado"->>'alg'='A256GCM'),
 "expiraEm" timestamptz NOT NULL,"revogadoEm" timestamptz,"baixadoEm" timestamptz,"criadoEm" timestamptz NOT NULL DEFAULT clock_timestamp(), CHECK("expiraEm">"criadoEm")
);
CREATE INDEX "ExportacaoTitular_clinicaId_solicitacaoId_idx" ON "ExportacaoTitular"("clinicaId","solicitacaoId");
-- Trilhas/comandos não podem ser reescritos nem excluídos. TRUNCATE reservado ao harness/DBA.
CREATE FUNCTION preservar_trilha_titular() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'Trilha de privacidade imutavel' USING ERRCODE='42501'; END $$;
DO $$ DECLARE t text; BEGIN FOREACH t IN ARRAY ARRAY['ComandoTitular','EventoSolicitacaoTitular','AnaliseRetencaoCategoria','BloqueioLegalTitular'] LOOP EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION preservar_trilha_titular()',t||'_imutavel',t); END LOOP; END $$;
CREATE FUNCTION conferir_comando_titular() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE c "ComandoTitular"; s "SolicitacaoTitular";
BEGIN
 SELECT * INTO c FROM "ComandoTitular" WHERE id=NEW.id;
 SELECT * INTO s FROM "SolicitacaoTitular" WHERE id=c."solicitacaoId";
 IF c.id IS NULL OR c."clinicaId"<>s."clinicaId" OR NOT EXISTS(SELECT 1 FROM "Usuario" u JOIN "Clinica" cl ON cl.id=u."clinicaId" JOIN "UsuarioPerfil" up ON up."usuarioId"=u.id JOIN "Perfil" p ON p.id=up."perfilId" WHERE u.id=c."atorId" AND u."clinicaId"=c."clinicaId" AND u.ativo AND u."desativadoEm" IS NULL AND cl.ativa AND p.codigo='admin') OR NOT EXISTS(SELECT 1 FROM "EventoSolicitacaoTitular" e WHERE e."comandoId"=c.id AND e."solicitacaoId"=s.id AND e."clinicaId"=c."clinicaId" AND e."atorId"=c."atorId" AND e.acao=c.acao) THEN RAISE EXCEPTION 'Privacidade exige admin e auditoria correlacionada' USING ERRCODE='42501'; END IF;
 RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER "ComandoTitular_auditoria" AFTER INSERT ON "ComandoTitular" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION conferir_comando_titular();
CREATE FUNCTION conferir_solicitacao_titular() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM "Paciente" p WHERE p.id=NEW."pacienteId" AND p."clinicaId"=NEW."clinicaId") THEN RAISE EXCEPTION 'Paciente fora do contexto' USING ERRCODE='42501'; END IF;
 IF TG_OP='UPDATE' AND (NEW.id<>OLD.id OR NEW."clinicaId"<>OLD."clinicaId" OR NEW."pacienteId"<>OLD."pacienteId" OR NEW.tipo<>OLD.tipo OR NEW."criadoEm" IS DISTINCT FROM OLD."criadoEm" OR NEW."autorId"<>OLD."autorId" OR NEW.versao<>OLD.versao+1 OR NEW."ultimoComandoId"=OLD."ultimoComandoId") THEN RAISE EXCEPTION 'Revisao de privacidade invalida' USING ERRCODE='42501'; END IF;
 RETURN NEW;
END $$;
CREATE FUNCTION carimbar_criacao_titular() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN NEW."criadoEm"=clock_timestamp(); NEW."atualizadoEm"=NEW."criadoEm"; RETURN NEW; END $$;
CREATE TRIGGER "SolicitacaoTitular_00_criacao" BEFORE INSERT ON "SolicitacaoTitular" FOR EACH ROW EXECUTE FUNCTION carimbar_criacao_titular();
CREATE TRIGGER "SolicitacaoTitular_contexto" BEFORE INSERT OR UPDATE ON "SolicitacaoTitular" FOR EACH ROW EXECUTE FUNCTION conferir_solicitacao_titular();
CREATE FUNCTION auditar_solicitacao_titular() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM "ComandoTitular" c JOIN "EventoSolicitacaoTitular" e ON e."comandoId"=c.id WHERE c.id=NEW."ultimoComandoId" AND c."solicitacaoId"=NEW.id AND c."clinicaId"=NEW."clinicaId" AND e.versao=NEW.versao AND c.xmin=(pg_current_xact_id()::text)::xid AND c.resultado->>'id'=NEW.id::text AND (c.resultado->>'versao')::integer=NEW.versao) THEN RAISE EXCEPTION 'Solicitacao sem auditoria de versao' USING ERRCODE='42501'; END IF; RETURN NULL; END $$;
CREATE CONSTRAINT TRIGGER "SolicitacaoTitular_auditoria" AFTER INSERT OR UPDATE ON "SolicitacaoTitular" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION auditar_solicitacao_titular();
REVOKE ALL ON "SolicitacaoTitular","ComandoTitular","EventoSolicitacaoTitular","AnaliseRetencaoCategoria","BloqueioLegalTitular","ExportacaoTitular" FROM PUBLIC;
-- Toda filha deve pertencer ao comando novo, à solicitação e ao tenant auditados.
CREATE FUNCTION conferir_filha_titular() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE c "ComandoTitular"; s "SolicitacaoTitular"; esperado text;
BEGIN
 SELECT * INTO c FROM "ComandoTitular" WHERE id=NEW."comandoId";
 SELECT * INTO s FROM "SolicitacaoTitular" WHERE id=NEW."solicitacaoId";
 esperado=CASE TG_TABLE_NAME WHEN 'AnaliseRetencaoCategoria' THEN 'analisar' WHEN 'BloqueioLegalTitular' THEN 'bloquear' WHEN 'ExportacaoTitular' THEN 'exportar' ELSE c.acao END;
 IF c.id IS NULL OR s.id IS NULL OR c."clinicaId"<>NEW."clinicaId" OR s."clinicaId"<>NEW."clinicaId" OR c."solicitacaoId"<>s.id OR c.acao<>esperado OR NOT EXISTS(SELECT 1 FROM "ComandoTitular" fresco WHERE fresco.id=c.id AND fresco.xmin=(pg_current_xact_id()::text)::xid) OR NOT EXISTS(SELECT 1 FROM "EventoSolicitacaoTitular" e WHERE e."comandoId"=c.id AND e."solicitacaoId"=s.id AND e."clinicaId"=s."clinicaId" AND e."atorId"=c."atorId") THEN RAISE EXCEPTION 'Filha de privacidade fora do comando auditado' USING ERRCODE='42501'; END IF;
 IF TG_TABLE_NAME='EventoSolicitacaoTitular' THEN
  IF NEW."atorId"<>c."atorId" OR NEW.acao<>c.acao THEN RAISE EXCEPTION 'Evento divergente'; END IF;
 ELSIF TG_TABLE_NAME='BloqueioLegalTitular' THEN
  IF NEW."pacienteId"<>s."pacienteId" OR NEW.versao<>COALESCE((SELECT MAX(b.versao)+1 FROM "BloqueioLegalTitular" b WHERE b."clinicaId"=NEW."clinicaId" AND b."pacienteId"=NEW."pacienteId" AND b.categoria=NEW.categoria AND b.id<>NEW.id),1) THEN RAISE EXCEPTION 'Bloqueio fora do paciente ou versao'; END IF;
 ELSIF TG_TABLE_NAME='ExportacaoTitular' THEN
  IF NEW."destinatarioUsuarioId"<>c."atorId" OR NEW."solicitacaoVersao" IS DISTINCT FROM (c.resultado->>'versao')::integer OR NOT EXISTS(SELECT 1 FROM "Usuario" u JOIN "UsuarioPerfil" up ON up."usuarioId"=u.id JOIN "Perfil" p ON p.id=up."perfilId" WHERE u.id=NEW."destinatarioUsuarioId" AND u."clinicaId"=s."clinicaId" AND u.ativo AND u."desativadoEm" IS NULL AND p.codigo='admin') THEN RAISE EXCEPTION 'Destinatario/versao de exportacao invalida'; END IF;
  IF jsonb_array_length(NEW.categorias) NOT BETWEEN 1 AND 3 OR EXISTS(SELECT 1 FROM jsonb_array_elements_text(NEW.categorias) categoria WHERE categoria NOT IN ('cadastro','contatos','representacao')) OR (SELECT count(DISTINCT v) FROM jsonb_array_elements_text(NEW.categorias) v)<>jsonb_array_length(NEW.categorias) THEN RAISE EXCEPTION 'Escopo de exportacao invalido'; END IF;
  IF NOT EXISTS(SELECT 1 FROM "NonceClinico" n JOIN "ChaveClinica" k ON k.id=n."keyId" WHERE n."keyId"=NEW."conteudoCifrado"->>'keyId' AND n.nonce=NEW."conteudoCifrado"->>'nonce') THEN RAISE EXCEPTION 'Exportacao sem reserva de chave/nonce'; END IF;
 END IF;
 RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER "AnaliseRetencaoCategoria_contexto" AFTER INSERT ON "AnaliseRetencaoCategoria" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION conferir_filha_titular();
CREATE CONSTRAINT TRIGGER "BloqueioLegalTitular_contexto" AFTER INSERT ON "BloqueioLegalTitular" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION conferir_filha_titular();
CREATE CONSTRAINT TRIGGER "ExportacaoTitular_contexto" AFTER INSERT ON "ExportacaoTitular" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION conferir_filha_titular();
CREATE CONSTRAINT TRIGGER "EventoSolicitacaoTitular_contexto" AFTER INSERT ON "EventoSolicitacaoTitular" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION conferir_filha_titular();
CREATE FUNCTION proteger_exportacao_titular() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Exportacao preservada' USING ERRCODE='42501'; END IF;
 IF (to_jsonb(NEW)-ARRAY['revogadoEm','baixadoEm']) IS DISTINCT FROM (to_jsonb(OLD)-ARRAY['revogadoEm','baixadoEm']) OR (OLD."revogadoEm" IS NOT NULL AND NEW."revogadoEm" IS DISTINCT FROM OLD."revogadoEm") OR (OLD."baixadoEm" IS NOT NULL AND NEW."baixadoEm" IS DISTINCT FROM OLD."baixadoEm") OR ((NEW."revogadoEm" IS DISTINCT FROM OLD."revogadoEm")=(NEW."baixadoEm" IS DISTINCT FROM OLD."baixadoEm")) THEN RAISE EXCEPTION 'Exportacao imutavel fora de revogacao/download' USING ERRCODE='42501'; END IF;
 IF NEW."baixadoEm" IS DISTINCT FROM OLD."baixadoEm" AND (OLD."revogadoEm" IS NOT NULL OR OLD."expiraEm"<=clock_timestamp()) THEN RAISE EXCEPTION 'Exportacao expirada/revogada'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER "ExportacaoTitular_imutavel" BEFORE UPDATE OR DELETE ON "ExportacaoTitular" FOR EACH ROW EXECUTE FUNCTION proteger_exportacao_titular();
CREATE FUNCTION auditar_mutacao_exportacao_titular() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE c "ComandoTitular"; s "SolicitacaoTitular"; acao_esperada text;
BEGIN
 SELECT * INTO s FROM "SolicitacaoTitular" WHERE id=NEW."solicitacaoId";
 SELECT * INTO c FROM "ComandoTitular" WHERE id=s."ultimoComandoId";
 acao_esperada=CASE WHEN NEW."baixadoEm" IS DISTINCT FROM OLD."baixadoEm" THEN 'baixar' ELSE 'revogar_exportacao' END;
 IF c.id IS NULL OR c.id=OLD."comandoId" OR NOT EXISTS(SELECT 1 FROM "ComandoTitular" fresco WHERE fresco.id=c.id AND fresco.xmin=(pg_current_xact_id()::text)::xid) OR c.acao<>acao_esperada OR c."clinicaId"<>NEW."clinicaId" OR c."solicitacaoId"<>NEW."solicitacaoId" OR c.resultado->>'exportacaoId' IS DISTINCT FROM NEW.id::text OR NOT EXISTS(SELECT 1 FROM "EventoSolicitacaoTitular" e WHERE e."comandoId"=c.id AND e.versao=s.versao) OR (acao_esperada='baixar' AND c."atorId"<>NEW."destinatarioUsuarioId") THEN RAISE EXCEPTION 'Revogacao/download sem novo comando auditado' USING ERRCODE='42501'; END IF;
 RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER "ExportacaoTitular_mutacao_auditada" AFTER UPDATE ON "ExportacaoTitular" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION auditar_mutacao_exportacao_titular();

CREATE FUNCTION conferir_estado_titular_auditado() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE c "ComandoTitular";
BEGIN
 SELECT * INTO c FROM "ComandoTitular" WHERE id=NEW."ultimoComandoId";
 IF TG_OP='INSERT' THEN
  IF NEW."autorId"<>c."atorId" OR NEW.estado<>'recebida' OR NEW.versao<>1 OR NEW."identidadeReferencia" IS NOT NULL OR c.acao<>'criar' THEN RAISE EXCEPTION 'Estado inicial de privacidade invalido'; END IF;
 ELSE
  IF NEW.estado='pronta_para_entrega' AND OLD.estado IS DISTINCT FROM NEW.estado AND c.acao<>'exportar' THEN RAISE EXCEPTION 'Prontidao exige exportacao'; END IF;
  IF NEW.estado='entregue' AND OLD.estado IS DISTINCT FROM NEW.estado AND (OLD.estado<>'pronta_para_entrega' OR c.acao<>'baixar') THEN RAISE EXCEPTION 'Baixa exige exportacao preparada'; END IF;
  IF NEW."identidadeReferencia" IS DISTINCT FROM OLD."identidadeReferencia" AND c.acao<>'verificar' THEN RAISE EXCEPTION 'Identidade exige verificacao'; END IF;
  IF OLD.estado IN ('indeferida','cancelada') AND c.acao<>'revogar_exportacao' THEN RAISE EXCEPTION 'Solicitacao encerrada'; END IF;
 END IF;
 IF NEW.estado IN ('em_analise','pronta_para_entrega','entregue') AND NEW."identidadeReferencia" IS NULL THEN RAISE EXCEPTION 'Identidade nao verificada'; END IF;
 RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER "SolicitacaoTitular_estado_auditado" AFTER INSERT OR UPDATE ON "SolicitacaoTitular" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION conferir_estado_titular_auditado();
