BEGIN;
CREATE TABLE "ContratoMensalidade" (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), "clinicaId" uuid NOT NULL REFERENCES "Clinica"(id),
 "pacienteId" uuid NOT NULL REFERENCES "Paciente"(id), "profissionalId" uuid NOT NULL REFERENCES "Profissional"(id), "servicoId" uuid NOT NULL REFERENCES "Servico"(id),
 "responsavelId" uuid REFERENCES "ResponsavelPaciente"(id), "autorId" uuid NOT NULL REFERENCES "Usuario"(id),
 "chavePedido" uuid NOT NULL, "pedidoHash" char(64) NOT NULL CHECK("pedidoHash" ~ '^[a-f0-9]{64}$'),
 "valorMensalCentavos" integer NOT NULL CHECK("valorMensalCentavos">0 AND "valorMensalCentavos"<=999999999),
 "diaVencimento" integer NOT NULL CHECK("diaVencimento" BETWEEN 1 AND 31),
 "iniciaEm" date NOT NULL CHECK("iniciaEm" BETWEEN DATE '1900-01-01' AND DATE '9998-12-31' AND EXTRACT(DAY FROM "iniciaEm")=1),
 "terminaEm" date CHECK("terminaEm" BETWEEN DATE '1900-01-01' AND DATE '9998-12-31' AND "terminaEm">="iniciaEm" AND "terminaEm"=(date_trunc('month',"terminaEm")+INTERVAL '1 month - 1 day')::date),
 "criadoEm" timestamptz(3) NOT NULL DEFAULT clock_timestamp(), UNIQUE("clinicaId","autorId","chavePedido")
);
CREATE INDEX "ContratoMensalidade_escopo_idx" ON "ContratoMensalidade"("clinicaId","pacienteId","profissionalId","servicoId");
CREATE TABLE "EncerramentoMensalidade" (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), "clinicaId" uuid NOT NULL REFERENCES "Clinica"(id),
 "contratoId" uuid NOT NULL UNIQUE REFERENCES "ContratoMensalidade"(id), "autorId" uuid NOT NULL REFERENCES "Usuario"(id),
 "chavePedido" uuid NOT NULL, "pedidoHash" char(64) NOT NULL CHECK("pedidoHash" ~ '^[a-f0-9]{64}$'),
 "encerraEm" date NOT NULL CHECK("encerraEm" BETWEEN DATE '1900-01-01' AND DATE '9998-12-31' AND "encerraEm"=(date_trunc('month',"encerraEm")+INTERVAL '1 month - 1 day')::date),
 motivo varchar(32) NOT NULL CHECK(motivo IN ('solicitacao_paciente','alteracao_contratual','encerramento_atendimento')),
 "criadoEm" timestamptz(3) NOT NULL DEFAULT clock_timestamp(), UNIQUE("clinicaId","autorId","chavePedido")
);
CREATE FUNCTION proteger_mensalidade() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE hoje date; c "ContratoMensalidade"; limite date;
BEGIN
 IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'Contrato e encerramento imutaveis'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('recebiveis:'||NEW."clinicaId"::text,0));
 IF NOT EXISTS(SELECT 1 FROM "Usuario" u JOIN "UsuarioPerfil" up ON up."usuarioId"=u.id JOIN "Perfil" p ON p.id=up."perfilId" JOIN "Clinica" cl ON cl.id=u."clinicaId" WHERE u.id=NEW."autorId" AND u."clinicaId"=NEW."clinicaId" AND u.ativo AND u."desativadoEm" IS NULL AND cl.ativa AND p.codigo IN ('admin','financeiro')) THEN RAISE EXCEPTION 'Mensalidade fora do escopo autorizado'; END IF;
 SELECT (clock_timestamp() AT TIME ZONE "fusoHorario")::date INTO hoje FROM "Clinica" WHERE id=NEW."clinicaId";
 IF TG_TABLE_NAME='ContratoMensalidade' THEN
  IF NEW."iniciaEm"<=(date_trunc('month',hoje)+INTERVAL '1 month - 1 day')::date THEN RAISE EXCEPTION 'Mensalidade exige inicio futuro'; END IF;
  IF NOT EXISTS(SELECT 1 FROM "Paciente" WHERE id=NEW."pacienteId" AND "clinicaId"=NEW."clinicaId" AND situacao='ativo' AND "arquivadoEm" IS NULL)
   OR NOT EXISTS(SELECT 1 FROM "Servico" WHERE id=NEW."servicoId" AND "clinicaId"=NEW."clinicaId" AND ativo AND especialidade='psicologia')
   OR NOT EXISTS(SELECT 1 FROM "Profissional" p JOIN "HabilitacaoProfissional" h ON h."profissionalId"=p.id WHERE p.id=NEW."profissionalId" AND p."clinicaId"=NEW."clinicaId" AND p.ativo AND h.ativo AND h.especialidade='psicologia') THEN RAISE EXCEPTION 'Paciente ou atendimento incompativel'; END IF;
  IF NEW."responsavelId" IS NOT NULL AND NOT EXISTS(SELECT 1 FROM "ResponsavelPaciente" WHERE id=NEW."responsavelId" AND "pacienteId"=NEW."pacienteId" AND ativo AND "verificadoEm"<=hoje AND ("validadeAte" IS NULL OR "validadeAte">=hoje)) THEN RAISE EXCEPTION 'Pagador incompativel'; END IF;
  IF EXISTS(SELECT 1 FROM "ContratoMensalidade" m LEFT JOIN "EncerramentoMensalidade" e ON e."contratoId"=m.id
   WHERE m."clinicaId"=NEW."clinicaId" AND m."pacienteId"=NEW."pacienteId" AND m."profissionalId"=NEW."profissionalId" AND m."servicoId"=NEW."servicoId"
   AND daterange(m."iniciaEm",LEAST(m."terminaEm",e."encerraEm")+1,'[)') && daterange(NEW."iniciaEm",NEW."terminaEm"+1,'[)')) THEN RAISE EXCEPTION 'Mensalidades sobrepostas'; END IF;
 ELSE
  SELECT * INTO c FROM "ContratoMensalidade" WHERE id=NEW."contratoId";
  IF NOT FOUND OR c."clinicaId"<>NEW."clinicaId" THEN RAISE EXCEPTION 'Contrato fora do escopo'; END IF;
  limite := (date_trunc('month',hoje)+INTERVAL '1 month - 1 day')::date;
  IF NEW."encerraEm"<limite OR NEW."encerraEm"<c."iniciaEm"-1 OR (c."terminaEm" IS NOT NULL AND NEW."encerraEm">c."terminaEm") THEN RAISE EXCEPTION 'Encerramento invalido ou retroativo'; END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER "ContratoMensalidade_preservar" BEFORE INSERT OR UPDATE OR DELETE ON "ContratoMensalidade" FOR EACH ROW EXECUTE FUNCTION proteger_mensalidade();
CREATE TRIGGER "EncerramentoMensalidade_preservar" BEFORE INSERT OR UPDATE OR DELETE ON "EncerramentoMensalidade" FOR EACH ROW EXECUTE FUNCTION proteger_mensalidade();
ALTER TABLE "EventoFinanceiro" DROP CONSTRAINT "EventoFinanceiro_recurso_check";
ALTER TABLE "EventoFinanceiro" ADD CONSTRAINT "EventoFinanceiro_recurso_check" CHECK(recurso IN ('regra_preco','snapshot_preco','cobranca','pagamento','estorno_pagamento','pacote','mensalidade'));
REVOKE ALL ON "ContratoMensalidade","EncerramentoMensalidade" FROM PUBLIC;
COMMIT;
