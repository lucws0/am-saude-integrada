-- Apenas documento técnico interno: não altera numeração nem autoriza emissão fiscal.
CREATE FUNCTION fonte_documento_recibo(cid uuid,rid uuid) RETURNS jsonb LANGUAGE plpgsql VOLATILE AS $$
DECLARE r record; a record; alocacoes jsonb='[]'; profissionais jsonb; soma bigint=0;
BEGIN
 SELECT rc.id,rc.numero,rc."emitidoEm",p.id AS pid,p.metodo,p."recebidoEm",p."valorCentavos"
 INTO r FROM "ReciboPagamento" rc JOIN "Pagamento" p ON p.id=rc."pagamentoId" AND p."clinicaId"=rc."clinicaId"
 WHERE rc.id=rid AND rc."clinicaId"=cid;
 IF r.id IS NULL THEN RETURN NULL; END IF;
 FOR a IN SELECT al.id,al."cobrancaId",al."valorCentavos",b."pacienteId",btrim(pa.nome) nome
 FROM "AlocacaoPagamento" al JOIN "Cobranca" b ON b.id=al."cobrancaId" AND b."clinicaId"=cid
 JOIN "Paciente" pa ON pa.id=b."pacienteId" AND pa."clinicaId"=cid
 WHERE al."pagamentoId"=r.pid ORDER BY al.id LOOP
  -- Fontes financeiras concretas; o operador deve declarar exatamente este conjunto.
  -- Não escolhe emitente/pagador nem transforma profissional em beneficiário do dinheiro.
  SELECT COALESCE(jsonb_agg(jsonb_build_object('profissionalId',pr.id,'nome',btrim(pr.nome)) ORDER BY pr.id),'[]'::jsonb)
  INTO profissionais FROM "Profissional" pr WHERE pr."clinicaId"=cid AND pr.id IN (
   SELECT sp."profissionalId" FROM "ItemCobranca" i JOIN "SnapshotPreco" sp ON sp.id=i."snapshotPrecoId" AND sp."clinicaId"=cid WHERE i."cobrancaId"=a."cobrancaId"
   UNION SELECT ct."profissionalId" FROM "ItemCobranca" i JOIN "CompetenciaMensalidade" m ON m.id=i."competenciaMensalidadeId" AND m."clinicaId"=cid
    JOIN "ContratoMensalidade" ct ON ct.id=m."contratoId" AND ct."clinicaId"=cid WHERE i."cobrancaId"=a."cobrancaId"
   UNION SELECT s."profissionalId" FROM "OrigemFaturamentoSessao" o JOIN "Sessao" s ON s.id=o."sessaoId" AND s."clinicaId"=cid
    WHERE o."clinicaId"=cid AND o."cobrancaId"=a."cobrancaId"
  );
  IF jsonb_array_length(profissionais) NOT BETWEEN 1 AND 1000 OR length(a.nome) NOT BETWEEN 1 AND 160 THEN RETURN NULL; END IF;
  alocacoes=alocacoes||jsonb_build_array(jsonb_build_object('alocacaoId',a.id,'clinicaId',cid,'pagamentoId',r.pid,
   'cobrancaId',a."cobrancaId",'valorCentavos',a."valorCentavos",'beneficiario',jsonb_build_object('pacienteId',a."pacienteId",'nome',a.nome),'profissionais',profissionais));
  soma=soma+a."valorCentavos";
 END LOOP;
 IF jsonb_array_length(alocacoes) NOT BETWEEN 1 AND 20 OR soma<>r."valorCentavos"
 OR jsonb_array_length(alocacoes)<>(SELECT count(*) FROM "AlocacaoPagamento" WHERE "pagamentoId"=r.pid) THEN RETURN NULL; END IF;
 RETURN jsonb_build_object('origem',jsonb_build_object('clinicaId',cid,'reciboId',r.id,'pagamentoId',r.pid,'referencia','REC-'||lpad(r.numero::text,greatest(8,length(r.numero::text)),'0')),
 'emitidoEm',to_char(r."emitidoEm" AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
 'pagamento',jsonb_build_object('id',r.pid,'clinicaId',cid,'metodo',r.metodo,'recebidoEm',to_char(r."recebidoEm" AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),'valorCentavos',r."valorCentavos"),'alocacoes',alocacoes);
END $$;
CREATE FUNCTION assinatura_fonte_documento_recibo(cid uuid,rid uuid) RETURNS text LANGUAGE sql VOLATILE AS $$
 SELECT encode(sha256(convert_to(fonte_documento_recibo(cid,rid)::text,'UTF8')),'hex');
$$;
CREATE FUNCTION texto_documento_recibo_valido(v jsonb) RETURNS boolean LANGUAGE sql IMMUTABLE AS $$
 SELECT COALESCE(jsonb_typeof(v)='string' AND length(v#>>'{}') BETWEEN 1 AND 160
 AND (v#>>'{}')=btrim(v#>>'{}') AND (v#>>'{}') !~ '[[:cntrl:]]',false);
$$;
CREATE FUNCTION montar_original_documento_recibo(cid uuid,rid uuid,d jsonb) RETURNS jsonb LANGUAGE plpgsql VOLATILE AS $$
DECLARE f jsonb; parte jsonb; a jsonb; ref jsonb; alocacoes jsonb='[]'; ids jsonb;
BEGIN
 f=fonte_documento_recibo(cid,rid);
 IF f IS NULL OR jsonb_typeof(d) IS DISTINCT FROM 'object'
 OR d->>'reciboId' IS DISTINCT FROM rid::text OR d->>'fonteConferida' IS DISTINCT FROM assinatura_fonte_documento_recibo(cid,rid)
 OR d->'confirmarDeclaracaoDeFontes' IS DISTINCT FROM 'true'::jsonb
 OR NOT texto_documento_recibo_valido(d->'referenciaValidacaoProposta')
 OR jsonb_typeof(d->'alocacoes') IS DISTINCT FROM 'array'
 OR d-ARRAY['reciboId','chavePedido','fonteConferida','emitente','pagador','referenciaValidacaoProposta','confirmarDeclaracaoDeFontes','alocacoes']::text[]<>'{}'::jsonb
 THEN RAISE EXCEPTION 'Declaracao documental incompativel'; END IF;
 FOR parte IN SELECT value FROM jsonb_array_elements(jsonb_build_array(d->'emitente',d->'pagador')) LOOP
  IF jsonb_typeof(parte) IS DISTINCT FROM 'object' OR parte->>'tipo' IS NULL OR parte->>'tipo' NOT IN ('PF','PJ')
  OR parte->>'fonte' IS DISTINCT FROM 'declaracao_documental' OR NOT texto_documento_recibo_valido(parte->'nome')
  OR NOT texto_documento_recibo_valido(parte->'referenciaFonte')
  OR parte-ARRAY['tipo','nome','fonte','referenciaFonte']::text[]<>'{}'::jsonb THEN RAISE EXCEPTION 'Partes documentais invalidas'; END IF;
 END LOOP;
 IF jsonb_array_length(d->'alocacoes')<>jsonb_array_length(f->'alocacoes') THEN RAISE EXCEPTION 'Declaracao omite alocacoes'; END IF;
 FOR a IN SELECT value FROM jsonb_array_elements(f->'alocacoes') LOOP
  IF (SELECT count(*) FROM jsonb_array_elements(d->'alocacoes') x WHERE x->>'alocacaoId'=a->>'alocacaoId')<>1
  THEN RAISE EXCEPTION 'Alocacao documental divergente'; END IF;
  SELECT value INTO ref FROM jsonb_array_elements(d->'alocacoes') WHERE value->>'alocacaoId'=a->>'alocacaoId';
  SELECT jsonb_agg(value->'profissionalId' ORDER BY value->>'profissionalId') INTO ids FROM jsonb_array_elements(a->'profissionais');
  IF NOT texto_documento_recibo_valido(ref->'referenciaFonte') OR ref->'profissionalIds' IS DISTINCT FROM ids
  OR ref-ARRAY['alocacaoId','referenciaFonte','profissionalIds']::text[]<>'{}'::jsonb THEN RAISE EXCEPTION 'Vinculos profissionais nao conferidos'; END IF;
  alocacoes=alocacoes||jsonb_build_array(a||jsonb_build_object('fonteProfissionais',jsonb_build_object('tipo','vinculos_da_cobranca_conferidos','referenciaFonte',ref->'referenciaFonte')));
 END LOOP;
 RETURN jsonb_build_object('formato',1,'natureza','recibo_financeiro_interno','origem',f->'origem','emitidoEm',f->'emitidoEm','pagamento',f->'pagamento',
 'modelo',jsonb_build_object('versao',1,'decisao','D-16','estado','pendente_validacao','referenciaValidacaoProposta',d->'referenciaValidacaoProposta','confirmarDeclaracaoDeFontes',true),
 'emitente',d->'emitente','pagador',d->'pagador','alocacoes',alocacoes);
END $$;
CREATE TABLE "DocumentoRecibo" (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 "clinicaId" uuid NOT NULL REFERENCES "Clinica"(id),"reciboId" uuid NOT NULL UNIQUE REFERENCES "ReciboPagamento"(id),
 "pagamentoId" uuid NOT NULL UNIQUE REFERENCES "Pagamento"(id),"autorId" uuid NOT NULL REFERENCES "Usuario"(id),
 "chavePedido" uuid NOT NULL,"pedidoHash" char(64) NOT NULL CHECK("pedidoHash" ~ '^[a-f0-9]{64}$'),
 "fonteHash" char(64) NOT NULL CHECK("fonteHash" ~ '^[a-f0-9]{64}$'),declaracao jsonb NOT NULL,original jsonb NOT NULL,
 "originalHash" char(64) NOT NULL CHECK("originalHash" ~ '^[a-f0-9]{64}$'),"pdfOriginal" bytea NOT NULL CHECK(octet_length("pdfOriginal") BETWEEN 5 AND 16777216),
 "pdfHash" char(64) NOT NULL CHECK("pdfHash" ~ '^[a-f0-9]{64}$'),
 "criadoEm" timestamptz(3) NOT NULL DEFAULT clock_timestamp(),UNIQUE("clinicaId","autorId","chavePedido")
);
CREATE INDEX "DocumentoRecibo_clinicaId_reciboId_idx" ON "DocumentoRecibo"("clinicaId","reciboId");
CREATE FUNCTION proteger_documento_recibo() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE esperado jsonb;
BEGIN
 IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'Documento de recibo imutavel'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('recebiveis:'||NEW."clinicaId"::text,0));
 IF NOT EXISTS(SELECT 1 FROM "Usuario" u JOIN "Clinica" cl ON cl.id=u."clinicaId" AND cl.ativa
 JOIN "UsuarioPerfil" up ON up."usuarioId"=u.id JOIN "Perfil" p ON p.id=up."perfilId" AND p.codigo='admin'
 WHERE u.id=NEW."autorId" AND u."clinicaId"=NEW."clinicaId" AND u.ativo AND u."desativadoEm" IS NULL)
 THEN RAISE EXCEPTION 'Documento exige administrador atual'; END IF;
 IF NEW.declaracao->>'chavePedido' IS DISTINCT FROM NEW."chavePedido"::text
 OR NEW."fonteHash" IS DISTINCT FROM assinatura_fonte_documento_recibo(NEW."clinicaId",NEW."reciboId")
 OR NEW."pedidoHash" IS DISTINCT FROM encode(sha256(convert_to(NEW.declaracao::text,'UTF8')),'hex')
 THEN RAISE EXCEPTION 'Fonte ou pedido documental divergente'; END IF;
 esperado=montar_original_documento_recibo(NEW."clinicaId",NEW."reciboId",NEW.declaracao);
 IF NEW.original IS DISTINCT FROM esperado OR NEW."pagamentoId" IS DISTINCT FROM (esperado->'origem'->>'pagamentoId')::uuid
 OR NEW."originalHash" IS DISTINCT FROM encode(sha256(convert_to(esperado::text,'UTF8')),'hex')
 OR NEW."pdfHash" IS DISTINCT FROM encode(sha256(NEW."pdfOriginal"),'hex') OR substring(NEW."pdfOriginal" FROM 1 FOR 5)<>convert_to('%PDF-','UTF8')
 THEN RAISE EXCEPTION 'Original documental divergente'; END IF;
 IF EXISTS(SELECT 1 FROM "EstornoPagamento" WHERE "pagamentoId"=NEW."pagamentoId") THEN RAISE EXCEPTION 'Pagamento estornado nao admite novo documento'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER "DocumentoRecibo_proteger" BEFORE INSERT OR UPDATE OR DELETE ON "DocumentoRecibo" FOR EACH ROW EXECUTE FUNCTION proteger_documento_recibo();
CREATE FUNCTION auditar_documento_recibo() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM "EventoFinanceiro" e WHERE e.recurso='documento_recibo' AND e.acao='criar'
 AND e."registroId"=NEW.id AND e."clinicaId"=NEW."clinicaId" AND e."atorId"=NEW."autorId"
 AND e."correlacaoId"=NEW."chavePedido" AND e.xmin::text=(txid_current()%4294967296)::text)
 THEN RAISE EXCEPTION 'Documento exige auditoria nova na mesma transacao'; END IF;
 RETURN NEW;
END $$;
CREATE CONSTRAINT TRIGGER "DocumentoRecibo_auditoria" AFTER INSERT ON "DocumentoRecibo" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION auditar_documento_recibo();
REVOKE ALL ON "DocumentoRecibo" FROM PUBLIC;
