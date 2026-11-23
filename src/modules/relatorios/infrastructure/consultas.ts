import { validarRecurso, validarAcao, type Escopo } from "../../../shared/auth/policies/matriz";
import { AcessoNegado } from "../../../shared/auth/policies/erros";
import { Prisma } from "../../../shared/database/generated/prisma/client";
import type { AcessoDashboard } from "../application/acesso";
import type { PeriodoDashboard } from "../domain/dashboard";

export async function consultarOperacional(
  tx: Prisma.TransactionClient,
  acesso: AcessoDashboard,
  clinicaId: string,
  periodo: PeriodoDashboard,
  fuso: string,
  instante: Date,
) {
  const escopo = acesso.operacional ?? acesso.proprio;
  if (!escopo || escopo.clinicaId !== clinicaId) throw new AcessoNegado();
  validarRecurso(escopo, acesso.operacional ? "relatorioOperacional" : "relatorioProprio");
  validarAcao(escopo, "listar");
  const proprio = acesso.operacional ? null : acesso.proprio;
  if (
    proprio &&
    (!proprio.proprioProfissional || !proprio.profissionalId || !proprio.especialidades.length)
  )
    throw new AcessoNegado();
  const escopoSessao = proprio
    ? Prisma.sql`AND s."profissionalId"=${proprio.profissionalId}::uuid AND EXISTS (SELECT 1 FROM "Servico" sv WHERE sv.id=s."servicoId" AND sv."clinicaId"=s."clinicaId" AND sv.especialidade::text IN (${Prisma.join(proprio.especialidades)}))`
    : Prisma.empty;
  const profissionais = await tx.$queryRaw<
    {
      profissionalId: string;
      nome: string;
      total: number;
      compareceu: number;
      faltou: number;
      pendentes: number;
      canceladas: number;
      remarcadas: number;
    }[]
  >`
    SELECT s."profissionalId", p.nome, count(*)::int total,
      count(*) FILTER (WHERE s.status='compareceu')::int compareceu,
      count(*) FILTER (WHERE s.status='faltou')::int faltou,
      count(*) FILTER (WHERE s.status IN ('agendado','confirmado'))::int pendentes,
      count(*) FILTER (WHERE s.status='cancelado')::int canceladas,
      count(*) FILTER (WHERE s.status='remarcado')::int remarcadas
    FROM "Sessao" s JOIN "Profissional" p ON p.id=s."profissionalId" AND p."clinicaId"=s."clinicaId"
    WHERE s."clinicaId"=${clinicaId}::uuid
      AND s.inicio >= (${periodo.inicio}::date::timestamp AT TIME ZONE ${fuso})
      AND s.inicio < ((${periodo.fim}::date+1)::timestamp AT TIME ZONE ${fuso}) ${escopoSessao}
    GROUP BY s."profissionalId",p.nome ORDER BY p.nome,s."profissionalId"`;
  const [pacientes] = await tx.$queryRaw<{ ativos: number }[]>`
    SELECT count(*)::int ativos FROM "Paciente" p
    WHERE p."clinicaId"=${clinicaId}::uuid AND p.situacao='ativo' AND p."arquivadoEm" IS NULL
    AND EXISTS (
      SELECT 1 FROM "VinculoAssistencial" v
      WHERE v."pacienteId"=p.id AND v."clinicaId"=p."clinicaId" AND v.ativo AND v.finalidade='assistencia'
        AND v."iniciaEm"<=${instante} AND (v."encerraEm" IS NULL OR v."encerraEm">${instante})
        ${proprio ? Prisma.sql`AND v."profissionalId"=${proprio.profissionalId}::uuid` : Prisma.empty}
        AND EXISTS (
          SELECT 1 FROM "Sessao" atividade JOIN "Servico" sv ON sv.id=atividade."servicoId" AND sv."clinicaId"=atividade."clinicaId"
          WHERE atividade."pacienteId"=p.id AND atividade."clinicaId"=p."clinicaId" AND atividade."profissionalId"=v."profissionalId"
            AND atividade.status='compareceu'
            AND atividade.inicio >= ((((${instante}::timestamptz AT TIME ZONE ${fuso})::date-89)::timestamp) AT TIME ZONE ${fuso})
            AND atividade.inicio <= ${instante}
            ${proprio ? Prisma.sql`AND sv.especialidade::text IN (${Prisma.join(proprio.especialidades)})` : Prisma.empty}
        )
    )`;
  // Capacidade atual, não uma reconstrução das configurações históricas.
  // Multiranges unem bloqueios sobrepostos antes da subtração e evitam descontá-los duas vezes.
  // A semana é convertida uma vez por profissional; a união de sessões evita cruzar cada
  // sessão com todas as janelas do período (o volume anual inviabilizava o plano anterior).
  const [ocupacao] = await tx.$queryRaw<
    { disponiveisSegundos: number; ocupadosSegundos: number }[]
  >`
    WITH dias AS (
      SELECT generate_series(${periodo.inicio}::date::timestamp,${periodo.fim}::date::timestamp,INTERVAL '1 day')::date dia
    ), profissionais AS (
      SELECT dp."profissionalId", dp.semana
      FROM "DisponibilidadeProfissional" dp
      JOIN "Profissional" p ON p.id=dp."profissionalId" AND p."clinicaId"=dp."clinicaId" AND p.ativo
      WHERE dp."clinicaId"=${clinicaId}::uuid
      ${proprio ? Prisma.sql`AND dp."profissionalId"=${proprio.profissionalId}::uuid` : Prisma.empty}
    ), semana AS (
      SELECT pr."profissionalId", w.dia, jsonb_agg(jsonb_build_object('inicio',w.inicio,'fim',w.fim)) janelas
      FROM profissionais pr CROSS JOIN LATERAL jsonb_to_recordset(pr.semana) AS w(dia int,inicio int,fim int)
      GROUP BY pr."profissionalId", w.dia
    ), janelas AS (
      SELECT pr."profissionalId", d.dia, COALESCE(e.janelas, s.janelas) janelas
      FROM profissionais pr CROSS JOIN dias d
      LEFT JOIN semana s ON s."profissionalId"=pr."profissionalId" AND s.dia=EXTRACT(DOW FROM d.dia)::int
      LEFT JOIN LATERAL (
        SELECT e.janelas FROM "ExcecaoDisponibilidade" e
        WHERE e."profissionalId"=pr."profissionalId" AND e."clinicaId"=${clinicaId}::uuid AND e.data=d.dia
      ) e ON true
    ), limites AS (
      SELECT "profissionalId", (dia::timestamp+make_interval(mins=>j.inicio)) AT TIME ZONE ${fuso} inicio,
        (dia::timestamp+make_interval(mins=>j.fim)) AT TIME ZONE ${fuso} fim
      FROM janelas CROSS JOIN LATERAL jsonb_to_recordset(COALESCE(janelas,'[]'::jsonb)) AS j(inicio int,fim int)
    ), periodos AS (
      SELECT "profissionalId", range_agg(tstzrange(inicio,fim,'[)')) janela FROM limites
      WHERE fim>inicio GROUP BY "profissionalId"
    ), livre AS (
      SELECT pr."profissionalId", pr.janela - COALESCE((
        SELECT range_agg(tstzrange(o.inicio,o.fim,'[)')) FROM "BloqueioAgenda" b
        JOIN "OcupacaoAgenda" o ON o.id=b."ocupacaoId" AND o."clinicaId"=b."clinicaId" AND o.ativa
        WHERE b."clinicaId"=${clinicaId}::uuid AND tstzrange(o.inicio,o.fim,'[)') && pr.janela
          AND (o."profissionalId"=pr."profissionalId" OR (o."profissionalId" IS NULL AND o."salaId" IS NULL))
      ),'{}'::tstzmultirange) intervalos
      FROM periodos pr
    ), sessoes AS (
      SELECT s."profissionalId", range_agg(tstzrange(s.inicio,s.fim,'[)')) intervalos
      FROM "Sessao" s
      WHERE s."clinicaId"=${clinicaId}::uuid AND s.status NOT IN ('cancelado','remarcado')
        AND s.inicio >= (${periodo.inicio}::date::timestamp AT TIME ZONE ${fuso})
        AND s.inicio < ((${periodo.fim}::date+1)::timestamp AT TIME ZONE ${fuso})
        ${escopoSessao}
      GROUP BY s."profissionalId"
    )
    SELECT COALESCE((SELECT SUM(EXTRACT(EPOCH FROM upper(x)-lower(x))) FROM livre l CROSS JOIN LATERAL unnest(l.intervalos) x),0)::float8 AS "disponiveisSegundos",
      COALESCE((SELECT SUM(EXTRACT(EPOCH FROM upper(i)-lower(i)))
        FROM sessoes ss JOIN livre l ON l."profissionalId"=ss."profissionalId"
        CROSS JOIN LATERAL unnest(ss.intervalos * l.intervalos) i),0)::float8 AS "ocupadosSegundos"`;
  return { profissionais, pacientesAtivos: pacientes.ativos, ocupacao };
}

export async function consultarFinanceiro(
  tx: Prisma.TransactionClient,
  escopo: Escopo,
  periodo: PeriodoDashboard,
  fuso: string,
) {
  validarRecurso(escopo, "relatorioFinanceiro");
  validarAcao(escopo, "listar");
  const clinicaId = escopo.clinicaId;
  const [totais] = await tx.$queryRaw<
    {
      emitidoCentavos: string;
      canceladoCentavos: string;
      recebidoCentavos: string;
      estornadoCentavos: string;
    }[]
  >`
    SELECT
      (SELECT COALESCE(SUM(c."liquidoCentavos"),0)::text FROM "Cobranca" c WHERE c."clinicaId"=${clinicaId}::uuid AND c."criadoEm">=(${periodo.inicio}::date::timestamp AT TIME ZONE ${fuso}) AND c."criadoEm"<((${periodo.fim}::date+1)::timestamp AT TIME ZONE ${fuso})) AS "emitidoCentavos",
      ((SELECT COALESCE(SUM(c."liquidoCentavos"),0) FROM "CancelamentoCobranca" x JOIN "Cobranca" c ON c.id=x."cobrancaId" AND c."clinicaId"=x."clinicaId" WHERE x."clinicaId"=${clinicaId}::uuid AND x."criadoEm">=(${periodo.inicio}::date::timestamp AT TIME ZONE ${fuso}) AND x."criadoEm"<((${periodo.fim}::date+1)::timestamp AT TIME ZONE ${fuso})) + (SELECT COALESCE(sum(e."creditoCentavos"),0) FROM "EncerramentoPacoteRegraA" e WHERE e."clinicaId"=${clinicaId}::uuid AND e."criadoEm">=(${periodo.inicio}::date::timestamp AT TIME ZONE ${fuso}) AND e."criadoEm"<((${periodo.fim}::date+1)::timestamp AT TIME ZONE ${fuso})))::text AS "canceladoCentavos",
      (SELECT COALESCE(SUM(p."valorCentavos"),0)::text FROM "Pagamento" p WHERE p."clinicaId"=${clinicaId}::uuid AND p."recebidoEm">=(${periodo.inicio}::date::timestamp AT TIME ZONE ${fuso}) AND p."recebidoEm"<((${periodo.fim}::date+1)::timestamp AT TIME ZONE ${fuso})) AS "recebidoCentavos",
      ((SELECT COALESCE(SUM(p."valorCentavos"),0) FROM "EstornoPagamento" e JOIN "Pagamento" p ON p.id=e."pagamentoId" AND p."clinicaId"=e."clinicaId" WHERE e."clinicaId"=${clinicaId}::uuid AND e."criadoEm">=(${periodo.inicio}::date::timestamp AT TIME ZONE ${fuso}) AND e."criadoEm"<((${periodo.fim}::date+1)::timestamp AT TIME ZONE ${fuso})) + (SELECT COALESCE(sum(r."valorCentavos"),0) FROM "ReversaoAlocacaoPagamento" r WHERE r."clinicaId"=${clinicaId}::uuid AND r."criadoEm">=(${periodo.inicio}::date::timestamp AT TIME ZONE ${fuso}) AND r."criadoEm"<((${periodo.fim}::date+1)::timestamp AT TIME ZONE ${fuso})))::text AS "estornadoCentavos"`;
  return totais;
}
