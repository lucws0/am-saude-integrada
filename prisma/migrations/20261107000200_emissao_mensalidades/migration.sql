BEGIN;
-- Origem explícita: preço avulso/pacote OU competência contratual.
ALTER TABLE "ItemCobranca" ALTER COLUMN "snapshotPrecoId" DROP NOT NULL;
ALTER TABLE "ItemCobranca" ADD COLUMN "competenciaMensalidadeId" uuid UNIQUE REFERENCES "CompetenciaMensalidade"(id);
ALTER TABLE "ItemCobranca" ADD CONSTRAINT "ItemCobranca_origem_check" CHECK (("snapshotPrecoId" IS NOT NULL)::int + ("competenciaMensalidadeId" IS NOT NULL)::int = 1);

CREATE OR REPLACE FUNCTION preservar_item_cobranca() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE c "Cobranca"; s "SnapshotPreco"; m "CompetenciaMensalidade"; contrato "ContratoMensalidade"; fim date; hoje date;
BEGIN
 IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'Item financeiro imutavel'; END IF;
 SELECT * INTO c FROM "Cobranca" WHERE id=NEW."cobrancaId";
 IF NOT FOUND OR c."emissaoTx"<>txid_current() THEN RAISE EXCEPTION 'Itens somente na transacao de emissao'; END IF;
 IF NEW."competenciaMensalidadeId" IS NULL THEN
  SELECT * INTO s FROM "SnapshotPreco" WHERE id=NEW."snapshotPrecoId";
  IF NOT FOUND OR s."clinicaId"<>c."clinicaId" OR s."autorId"<>c."autorId"
   OR NEW."valorCentavos"::bigint IS DISTINCT FROM (s.conteudo->>'valorCentavos')::bigint * NEW.quantidade::bigint
  THEN RAISE EXCEPTION 'Item diverge do snapshot e quantidade'; END IF;
 ELSE
  PERFORM pg_advisory_xact_lock(hashtextextended('recebiveis:'||c."clinicaId"::text,0));
  SELECT * INTO m FROM "CompetenciaMensalidade" WHERE id=NEW."competenciaMensalidadeId" AND "clinicaId"=c."clinicaId";
  IF NOT FOUND THEN RAISE EXCEPTION 'Competencia fora do escopo'; END IF;
  SELECT * INTO contrato FROM "ContratoMensalidade" WHERE id=m."contratoId" AND "clinicaId"=c."clinicaId";
  SELECT LEAST(contrato."terminaEm",e."encerraEm") INTO fim FROM (SELECT 1) base LEFT JOIN "EncerramentoMensalidade" e ON e."contratoId"=contrato.id;
  IF m."iniciaEm"<contrato."iniciaEm" OR (fim IS NOT NULL AND m."terminaEm">fim) THEN RAISE EXCEPTION 'Emissao fora da vigencia efetiva'; END IF;
  IF (c."pacienteId",c."responsavelId",c.vencimento,c."brutoCentavos",c."liquidoCentavos") IS DISTINCT FROM (contrato."pacienteId",contrato."responsavelId",m.vencimento,m."valorCentavos",m."valorCentavos")
   OR c."descontoCentavos"<>0 OR NEW."valorCentavos"<>m."valorCentavos" OR NEW.quantidade<>1 OR NEW.ordem<>0 OR NEW."snapshotPrecoId" IS NOT NULL
  THEN RAISE EXCEPTION 'Cobranca diverge da competencia contratada'; END IF;
  IF NOT EXISTS(SELECT 1 FROM "Usuario" u JOIN "UsuarioPerfil" up ON up."usuarioId"=u.id JOIN "Perfil" p ON p.id=up."perfilId" JOIN "Clinica" cl ON cl.id=u."clinicaId" WHERE u.id=c."autorId" AND u."clinicaId"=c."clinicaId" AND u.ativo AND u."desativadoEm" IS NULL AND cl.ativa AND p.codigo IN ('admin','financeiro')) THEN RAISE EXCEPTION 'Emissao mensal nao autorizada'; END IF;
  -- Os mesmos locks usados pelas alterações cadastrais estabilizam o contexto até o commit.
  PERFORM id FROM "Paciente" WHERE id=contrato."pacienteId" FOR SHARE;
  PERFORM id FROM "Servico" WHERE id=contrato."servicoId" FOR SHARE;
  PERFORM id FROM "Profissional" WHERE id=contrato."profissionalId" FOR SHARE;
  PERFORM id FROM "HabilitacaoProfissional" WHERE "profissionalId"=contrato."profissionalId" FOR SHARE;
  IF NOT EXISTS(SELECT 1 FROM "Paciente" WHERE id=contrato."pacienteId" AND "clinicaId"=c."clinicaId" AND situacao='ativo' AND "arquivadoEm" IS NULL)
   OR NOT EXISTS(SELECT 1 FROM "Servico" WHERE id=contrato."servicoId" AND "clinicaId"=c."clinicaId" AND ativo AND especialidade='psicologia')
   OR NOT EXISTS(SELECT 1 FROM "Profissional" p JOIN "HabilitacaoProfissional" h ON h."profissionalId"=p.id WHERE p.id=contrato."profissionalId" AND p."clinicaId"=c."clinicaId" AND p.ativo AND h.ativo AND h.especialidade='psicologia' AND h.conselho='CRP')
  THEN RAISE EXCEPTION 'Paciente ou atendimento indisponivel para emissao'; END IF;
  SELECT (clock_timestamp() AT TIME ZONE "fusoHorario")::date INTO hoje FROM "Clinica" WHERE id=c."clinicaId";
  IF contrato."responsavelId" IS NOT NULL THEN
   PERFORM id FROM "ResponsavelPaciente" WHERE id=contrato."responsavelId" FOR SHARE;
   IF NOT EXISTS(SELECT 1 FROM "ResponsavelPaciente" WHERE id=contrato."responsavelId" AND "pacienteId"=contrato."pacienteId" AND ativo AND "verificadoEm"<=hoje AND ("validadeAte" IS NULL OR "validadeAte">=hoje)) THEN RAISE EXCEPTION 'Pagador mensal indisponivel'; END IF;
  END IF;
 END IF;
 RETURN NEW;
END $$;

CREATE FUNCTION conferir_emissao_mensalidade() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE c "Cobranca";
BEGIN
 IF NEW."competenciaMensalidadeId" IS NULL THEN RETURN NULL; END IF;
 SELECT * INTO c FROM "Cobranca" WHERE id=NEW."cobrancaId";
 IF (SELECT count(*) FROM "ItemCobranca" WHERE "cobrancaId"=c.id)<>1 THEN RAISE EXCEPTION 'Mensalidade exige cobranca exclusiva'; END IF;
 IF NOT EXISTS(SELECT 1 FROM "EventoFinanceiro" e WHERE e.recurso='cobranca' AND e."registroId"=c.id AND e."correlacaoId"=NEW."competenciaMensalidadeId" AND e."clinicaId"=c."clinicaId" AND e."atorId"=c."autorId" AND e.acao='criar' AND e.xmin::text=(txid_current()%4294967296)::text) THEN RAISE EXCEPTION 'Emissao mensal exige auditoria na mesma transacao'; END IF;
 RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER "ItemCobranca_auditoria_mensal" AFTER INSERT ON "ItemCobranca" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION conferir_emissao_mensalidade();
CREATE FUNCTION impedir_pacote_mensalidade() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF EXISTS(SELECT 1 FROM "ItemCobranca" WHERE id=NEW."itemCobrancaId" AND "competenciaMensalidadeId" IS NOT NULL) THEN RAISE EXCEPTION 'Competencia mensal nao e venda de pacote'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER "Pacote_origem_avulsa" BEFORE INSERT ON "Pacote" FOR EACH ROW EXECUTE FUNCTION impedir_pacote_mensalidade();
COMMIT;
