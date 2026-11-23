BEGIN;
CREATE TABLE "CompetenciaMensalidade" (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 "clinicaId" uuid NOT NULL REFERENCES "Clinica"(id),
 "contratoId" uuid NOT NULL REFERENCES "ContratoMensalidade"(id),
 competencia varchar(7) NOT NULL CHECK(competencia ~ '^[0-9]{4}-(0[1-9]|1[0-2])$' AND competencia BETWEEN '1900-01' AND '9998-12'),
 "iniciaEm" date NOT NULL CHECK("iniciaEm" BETWEEN DATE '1900-01-01' AND DATE '9998-12-31'),
 "terminaEm" date NOT NULL CHECK("terminaEm">="iniciaEm" AND "terminaEm"<=DATE '9998-12-31'),
 vencimento date NOT NULL,
 "valorCentavos" integer NOT NULL CHECK("valorCentavos">0 AND "valorCentavos"<=999999999),
 "autorId" uuid NOT NULL REFERENCES "Usuario"(id),
 "criadoEm" timestamptz(3) NOT NULL DEFAULT clock_timestamp(),
 UNIQUE("contratoId",competencia)
);
CREATE INDEX "CompetenciaMensalidade_clinica_idx" ON "CompetenciaMensalidade"("clinicaId","contratoId",competencia);
CREATE FUNCTION proteger_competencia_mensalidade() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE c "ContratoMensalidade"; fim date; inicio date; ultimo date; vencimento date;
BEGIN
 IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'Competencia mensal imutavel'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('recebiveis:'||NEW."clinicaId"::text,0));
 IF NOT EXISTS(SELECT 1 FROM "Usuario" u JOIN "UsuarioPerfil" up ON up."usuarioId"=u.id JOIN "Perfil" p ON p.id=up."perfilId" JOIN "Clinica" cl ON cl.id=u."clinicaId" WHERE u.id=NEW."autorId" AND u."clinicaId"=NEW."clinicaId" AND u.ativo AND u."desativadoEm" IS NULL AND cl.ativa AND p.codigo IN ('admin','financeiro')) THEN RAISE EXCEPTION 'Competencia fora do escopo autorizado'; END IF;
 SELECT * INTO c FROM "ContratoMensalidade" WHERE id=NEW."contratoId" AND "clinicaId"=NEW."clinicaId";
 IF NOT FOUND THEN RAISE EXCEPTION 'Contrato fora do escopo'; END IF;
 inicio := (NEW.competencia||'-01')::date;
 ultimo := (date_trunc('month',inicio)+INTERVAL '1 month - 1 day')::date;
 SELECT LEAST(c."terminaEm",e."encerraEm") INTO fim FROM (SELECT 1) base LEFT JOIN "EncerramentoMensalidade" e ON e."contratoId"=c.id;
 IF inicio<c."iniciaEm" OR (fim IS NOT NULL AND inicio>fim) THEN RAISE EXCEPTION 'Competencia fora da vigencia efetiva'; END IF;
 vencimento := make_date(EXTRACT(YEAR FROM inicio)::int,EXTRACT(MONTH FROM inicio)::int,LEAST(c."diaVencimento",EXTRACT(DAY FROM ultimo)::int));
 IF NEW."iniciaEm"<>inicio OR NEW."terminaEm"<>ultimo OR NEW.vencimento<>vencimento OR NEW."valorCentavos"<>c."valorMensalCentavos" THEN RAISE EXCEPTION 'Competencia diverge das condicoes contratadas'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER "CompetenciaMensalidade_preservar" BEFORE INSERT OR UPDATE OR DELETE ON "CompetenciaMensalidade" FOR EACH ROW EXECUTE FUNCTION proteger_competencia_mensalidade();
ALTER TABLE "EventoFinanceiro" DROP CONSTRAINT "EventoFinanceiro_recurso_check";
ALTER TABLE "EventoFinanceiro" ADD CONSTRAINT "EventoFinanceiro_recurso_check" CHECK(recurso IN ('regra_preco','snapshot_preco','cobranca','pagamento','estorno_pagamento','pacote','mensalidade','competencia_mensalidade'));
CREATE INDEX "EventoFinanceiro_competencia_idx" ON "EventoFinanceiro"("registroId","correlacaoId") WHERE recurso='competencia_mensalidade';
CREATE FUNCTION conferir_auditoria_competencia() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM "EventoFinanceiro" e WHERE e.recurso='competencia_mensalidade' AND e."registroId"=NEW.id AND e."correlacaoId"=NEW.id AND e."clinicaId"=NEW."clinicaId" AND e."atorId"=NEW."autorId" AND e.acao='aplicar' AND e.xmin::text=(txid_current()%4294967296)::text) THEN
  RAISE EXCEPTION 'Competencia exige auditoria na mesma transacao';
 END IF;
 RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER "CompetenciaMensalidade_auditoria" AFTER INSERT ON "CompetenciaMensalidade" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION conferir_auditoria_competencia();
REVOKE ALL ON "CompetenciaMensalidade" FROM PUBLIC;
COMMIT;
