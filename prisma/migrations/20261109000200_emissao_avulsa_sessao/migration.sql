BEGIN;
LOCK TABLE "Cobranca","OrigemFaturamentoSessao" IN SHARE ROW EXCLUSIVE MODE;
ALTER TABLE "OrigemFaturamentoSessao" DROP CONSTRAINT "OrigemFaturamentoSessao_tipo_check";
ALTER TABLE "OrigemFaturamentoSessao" ADD CONSTRAINT "OrigemFaturamentoSessao_tipo_check" CHECK (
 (tipo IN ('pacote','mensalidade') AND "itemCobrancaId" IS NULL AND "chavePedido" IS NULL AND "pedidoHash" IS NULL AND "motivoVinculo" IS NULL AND "confirmacaoVinculo" IS NULL AND (
  (tipo='pacote' AND "pacoteId" IS NOT NULL AND "consumoId" IS NOT NULL AND "competenciaMensalidadeId" IS NULL AND "cobrancaId" IS NULL AND "autorId" IS NULL)
  OR (tipo='mensalidade' AND "pacoteId" IS NULL AND "consumoId" IS NULL AND "competenciaMensalidadeId" IS NOT NULL AND "cobrancaId" IS NOT NULL AND "autorId" IS NOT NULL)))
 OR (tipo='avulsa' AND "pacoteId" IS NULL AND "consumoId" IS NULL AND "competenciaMensalidadeId" IS NULL AND "cobrancaId" IS NOT NULL AND "autorId" IS NOT NULL
  AND "itemCobrancaId" IS NOT NULL AND "chavePedido" IS NOT NULL AND "pedidoHash" IS NOT NULL AND "pedidoHash" ~ '^[0-9a-f]{64}$'
  AND "motivoVinculo" IS NOT NULL AND "motivoVinculo" IN ('cobranca_manual_correspondente','emissao_avulsa_conferida') AND "confirmacaoVinculo" IS TRUE));
-- Emissores manuais, mensais e de pacote compartilham a razão, inclusive via SQL.
CREATE FUNCTION travar_emissao_cobranca() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('recebiveis:'||NEW."clinicaId"::text,0));
 RETURN NEW;
END $$;
CREATE TRIGGER "Cobranca_00_razao" BEFORE INSERT ON "Cobranca" FOR EACH ROW EXECUTE FUNCTION travar_emissao_cobranca();
CREATE FUNCTION conferir_emissao_avulsa_sessao() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE c "Cobranca"; s "Sessao"; p "SnapshotPreco";
BEGIN
 IF NEW.tipo<>'avulsa' OR NEW."motivoVinculo"<>'emissao_avulsa_conferida' THEN RETURN NEW; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('recebiveis:'||NEW."clinicaId"::text,0));
 SELECT * INTO c FROM "Cobranca" WHERE id=NEW."cobrancaId";
 SELECT * INTO s FROM "Sessao" WHERE id=NEW."sessaoId";
 SELECT sp.* INTO p FROM "ItemCobranca" i JOIN "SnapshotPreco" sp ON sp.id=i."snapshotPrecoId" WHERE i.id=NEW."itemCobrancaId";
 IF c.id IS NULL OR s.id IS NULL OR p.id IS NULL OR c."emissaoTx"<>txid_current()
  OR (c."autorId",c."chavePedido") IS DISTINCT FROM (NEW."autorId",NEW."chavePedido")
  OR c."descontoCentavos"<>0 OR c."motivoDesconto" IS NOT NULL
  OR NOT EXISTS(SELECT 1 FROM "SnapshotPreco" sp WHERE sp.id=p.id AND sp.xmin::text=(txid_current()%4294967296)::text)
  OR (p.conteudo->>'instante')::timestamptz IS DISTINCT FROM s.inicio
 THEN RAISE EXCEPTION 'Emissao avulsa exige cobranca nova sem desconto no instante da sessao'; END IF;
 IF NOT EXISTS(SELECT 1 FROM "Paciente" pa WHERE pa.id=s."pacienteId" AND pa."clinicaId"=NEW."clinicaId" AND pa.situacao='ativo' AND pa."arquivadoEm" IS NULL)
  OR NOT EXISTS(SELECT 1 FROM "Servico" se JOIN "Profissional" pr ON pr.id=s."profissionalId" JOIN "HabilitacaoProfissional" h ON h."profissionalId"=pr.id
   WHERE se.id=s."servicoId" AND se."clinicaId"=NEW."clinicaId" AND pr."clinicaId"=NEW."clinicaId" AND se.ativo AND pr.ativo AND h.ativo
   AND h.especialidade=se.especialidade::"Especialidade" AND h.conselho=(CASE WHEN se.especialidade='psicologia' THEN 'CRP' ELSE 'CREFITO' END)::"Conselho")
 THEN RAISE EXCEPTION 'Emissao avulsa exige paciente, servico e profissional ativos'; END IF;
 IF c."responsavelId" IS NOT NULL AND NOT EXISTS(SELECT 1 FROM "ResponsavelPaciente" r JOIN "Clinica" cl ON cl.id=NEW."clinicaId"
  WHERE r.id=c."responsavelId" AND r."pacienteId"=s."pacienteId" AND r.ativo
  AND r."verificadoEm"<=(clock_timestamp() AT TIME ZONE cl."fusoHorario")::date
  AND (r."validadeAte" IS NULL OR r."validadeAte">=(clock_timestamp() AT TIME ZONE cl."fusoHorario")::date))
 THEN RAISE EXCEPTION 'Emissao avulsa exige responsavel ativo e verificado'; END IF;
 IF EXISTS(SELECT 1 FROM "ItemCobranca" i JOIN "Cobranca" b ON b.id=i."cobrancaId" JOIN "SnapshotPreco" sp ON sp.id=i."snapshotPrecoId"
  WHERE i.id<>NEW."itemCobrancaId" AND b."clinicaId"=NEW."clinicaId" AND sp."clinicaId"=NEW."clinicaId"
  AND b."pacienteId"=s."pacienteId" AND sp."servicoId"=s."servicoId" AND sp."profissionalId"=s."profissionalId"
  AND i."competenciaMensalidadeId" IS NULL
  AND NOT EXISTS(SELECT 1 FROM "Pacote" pacote WHERE pacote."itemCobrancaId"=i.id)
  AND NOT EXISTS(SELECT 1 FROM "OrigemFaturamentoSessao" o WHERE o."itemCobrancaId"=i.id))
 THEN RAISE EXCEPTION 'Emissao avulsa exige conciliacao de candidatas manuais'; END IF;
 IF TG_WHEN='AFTER' AND NOT EXISTS(SELECT 1 FROM "EventoFinanceiro" e WHERE e.recurso='snapshot_preco' AND e.acao='aplicar' AND e."registroId"=p.id AND e."clinicaId"=NEW."clinicaId" AND e."atorId"=NEW."autorId" AND e."correlacaoId"=p."chavePedido" AND e.xmin::text=(txid_current()%4294967296)::text) THEN RAISE EXCEPTION 'Emissao avulsa exige auditoria do preco na mesma transacao'; END IF;
 IF TG_WHEN='AFTER' AND NOT EXISTS(SELECT 1 FROM "EventoFinanceiro" e WHERE e.recurso='cobranca' AND e.acao='criar' AND e."registroId"=c.id AND e."clinicaId"=NEW."clinicaId" AND e."atorId"=NEW."autorId" AND e."correlacaoId"=NEW."chavePedido" AND e.xmin::text=(txid_current()%4294967296)::text) THEN RAISE EXCEPTION 'Emissao avulsa exige auditoria da cobranca na mesma transacao'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER "OrigemFaturamentoSessao_emissao_avulsa" BEFORE INSERT ON "OrigemFaturamentoSessao" FOR EACH ROW EXECUTE FUNCTION conferir_emissao_avulsa_sessao();
CREATE CONSTRAINT TRIGGER "OrigemFaturamentoSessao_emissao_avulsa_final" AFTER INSERT ON "OrigemFaturamentoSessao" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION conferir_emissao_avulsa_sessao();
COMMIT;
