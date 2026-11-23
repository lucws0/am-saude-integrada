import type { Prisma, PrismaClient } from "../shared/database/generated/prisma/client";
import { autorizar, type Solicitante } from "../shared/auth/policies/servidor";
import { AcessoNegado } from "../shared/auth/policies/erros";
import { travarRazao } from "../modules/financeiro/application/recebiveis";
import { AuditoriaFinanceiraIndisponivel } from "../modules/financeiro/application/precos";
import { emitirMensalidadeNaTransacao } from "../modules/financeiro/application/mensalidades/emitir";
import { dataFinanceiraNoFuso } from "../modules/financeiro/domain/cobrancas";
import { competenciaMensalSchema } from "../modules/financeiro/domain/mensalidades/contrato";
import {
  loteWorkerMensalSchema,
  planejarNovaTentativa,
  type CodigoFalhaMensal,
} from "../modules/financeiro/domain/mensalidades/worker";
import { sqlStateFinanceiro } from "../modules/financeiro/infrastructure/erros-postgres";
type Tx = Prisma.TransactionClient;
type Tentativa = { contratoId: string; versao: number };
export type ResultadoWorkerMensal =
  | { tipo: "ocioso" }
  | { tipo: "processado"; emitidas: number; reutilizadas: number; pendente: boolean }
  | { tipo: "falha"; codigo: CodigoFalhaMensal; tentarApos: string }
  | { tipo: "falha_superada" };
async function permitir(tx: Tx, ator: Solicitante) {
  await autorizar(tx, ator, "financeiro", "criar");
  await autorizar(tx, ator, "financeiro", "alterar");
  await travarRazao(tx, ator.clinicaId);
  await autorizar(tx, ator, "financeiro", "criar");
  await autorizar(tx, ator, "financeiro", "alterar");
}
function codigoSeguro(e: unknown): CodigoFalhaMensal {
  if (e instanceof AuditoriaFinanceiraIndisponivel) return "auditoria_indisponivel";
  if (e instanceof AcessoNegado) return "contexto_indisponivel";
  if (["40001", "40P01", "55P03"].includes(sqlStateFinanceiro(e) ?? "")) return "concorrencia";
  return "operacao_indisponivel";
}
async function salvar(
  tx: Tx,
  ator: Solicitante,
  tentativa: Tentativa,
  dados: {
    falhasConsecutivas: number;
    resultado: "falha" | "pendente" | "concluido";
    codigo: CodigoFalhaMensal | null;
    tentarApos: Date;
    atualizadoEm: Date;
  },
) {
  const data = { ...dados, atorId: ator.id };
  if (!tentativa.versao)
    await tx.processamentoMensalidade.create({
      data: { ...data, contratoId: tentativa.contratoId, clinicaId: ator.clinicaId },
    });
  else
    await tx.processamentoMensalidade.update({
      where: { contratoId: tentativa.contratoId },
      data: { ...data, versao: tentativa.versao + 1 },
    });
}
/** Uma clínica por chamada; lock financeiro serializa emissores e demais operações.
 * Cobranças, não um cursor volátil, são a referência de trabalho já concluído.
 */
export function criarWorkerMensalidades(banco: PrismaClient) {
  return async (ator: Solicitante, entrada: unknown): Promise<ResultadoWorkerMensal> => {
    const { limiteMeses } = loteWorkerMensalSchema.parse(entrada);
    let tentativa: Tentativa | undefined;
    try {
      return await banco.$transaction(
        async (tx) => {
          await permitir(tx, ator);
          const agora = new Date();
          const cl = await tx.clinica.findUniqueOrThrow({
            where: { id: ator.clinicaId },
            select: { fusoHorario: true },
          });
          const hoje = dataFinanceiraNoFuso(agora, cl.fusoHorario);
          const competencia = competenciaMensalSchema.parse(hoje.slice(0, 7));
          const [c] = await tx.$queryRaw<Tentativa[]>`
     SELECT c.id AS "contratoId", COALESCE(p.versao,0) AS versao FROM "ContratoMensalidade" c
     LEFT JOIN "ProcessamentoMensalidade" p ON p."contratoId"=c.id
     LEFT JOIN "EncerramentoMensalidade" e ON e."contratoId"=c.id
     WHERE c."clinicaId"=${ator.clinicaId}::uuid AND c."iniciaEm"<=${hoje}::date
      AND (LEAST(c."terminaEm",e."encerraEm") IS NULL OR LEAST(c."terminaEm",e."encerraEm")>=c."iniciaEm")
      AND (p."tentarApos" IS NULL OR p."tentarApos"<=${agora})
     ORDER BY p."tentarApos" ASC NULLS FIRST,c.id LIMIT 1`;
          if (!c) return { tipo: "ocioso" };
          tentativa = c;
          const meses = await tx.$queryRaw<{ competencia: string }[]>`
     SELECT to_char(m.mes,'YYYY-MM') AS competencia FROM "ContratoMensalidade" c
     LEFT JOIN "EncerramentoMensalidade" e ON e."contratoId"=c.id
     CROSS JOIN LATERAL generate_series(c."iniciaEm"::timestamp,
      LEAST(c."terminaEm",e."encerraEm",(${competencia}||'-01')::date)::timestamp,INTERVAL '1 month') m(mes)
     WHERE c.id=${c.contratoId}::uuid AND c."clinicaId"=${ator.clinicaId}::uuid AND NOT EXISTS(
      SELECT 1 FROM "CompetenciaMensalidade" cm JOIN "ItemCobranca" i ON i."competenciaMensalidadeId"=cm.id
      WHERE cm."contratoId"=c.id AND cm.competencia=to_char(m.mes,'YYYY-MM'))
     ORDER BY m.mes LIMIT ${limiteMeses + 1}`;
          let emitidas = 0,
            reutilizadas = 0;
          for (const mes of meses.slice(0, limiteMeses)) {
            const r = await emitirMensalidadeNaTransacao(tx, ator, {
              contratoId: c.contratoId,
              competencia: mes.competencia,
            });
            if (r.reutilizado) reutilizadas++;
            else emitidas++;
          }
          const pendente = meses.length > limiteMeses,
            atualizadoEm = new Date();
          await salvar(tx, ator, c, {
            resultado: pendente ? "pendente" : "concluido",
            codigo: null,
            falhasConsecutivas: 0,
            atualizadoEm,
            tentarApos: new Date(atualizadoEm.getTime() + (pendente ? 1000 : 3600000)),
          });
          return { tipo: "processado", emitidas, reutilizadas, pendente };
        },
        { timeout: 30000 },
      );
    } catch (erro) {
      // Sem contrato escolhido, a falha é global (autorização/banco); o executor deve parar.
      if (!tentativa) throw erro;
      const falhou = tentativa,
        codigo = codigoSeguro(erro);
      // Outra transação: o lote financeiro falhou e já foi integralmente revertido.
      return banco.$transaction(
        async (tx) => {
          await permitir(tx, ator);
          const atual = await tx.processamentoMensalidade.findUnique({
            where: { contratoId: falhou.contratoId },
          });
          // Um sucesso ou falha mais recente nunca é sobrescrito por uma tentativa antiga.
          if ((atual?.versao ?? 0) !== falhou.versao) return { tipo: "falha_superada" };
          const atualizadoEm = new Date();
          const plano = planejarNovaTentativa(atual?.falhasConsecutivas ?? 0, atualizadoEm);
          await salvar(tx, ator, falhou, { ...plano, atualizadoEm, codigo, resultado: "falha" });
          return { tipo: "falha", codigo, tentarApos: plano.tentarApos.toISOString() };
        },
        { timeout: 15000 },
      );
    }
  };
}
