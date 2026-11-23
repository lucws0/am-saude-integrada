import { Prisma, type Cobranca } from "../../../shared/database/generated/prisma/client";
import type { Solicitante } from "../../../shared/auth/policies/servidor";
import { derivarSaldoCobranca, dataFinanceiraNoFuso } from "../domain/cobrancas";
export async function travarRazao(tx: Prisma.TransactionClient, clinicaId: string) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended('recebiveis:' || ${clinicaId}::uuid::text,0))`;
}
/** Chamar somente após autorização; o lock compartilha a mesma ordem das constraints SQL. */
export async function consultarSaldos(
  tx: Prisma.TransactionClient,
  ator: Solicitante,
  cobrancas: Cobranca[],
) {
  await travarRazao(tx, ator.clinicaId);
  const clinica = await tx.clinica.findUniqueOrThrow({
    where: { id: ator.clinicaId },
    select: { fusoHorario: true },
  });
  const hoje = dataFinanceiraNoFuso(new Date(), clinica.fusoHorario);
  if (!cobrancas.length)
    return { hoje, saldos: new Map<string, ReturnType<typeof derivarSaldoCobranca>>() };
  if (cobrancas.some((c) => c.clinicaId !== ator.clinicaId))
    throw new Error("Consulta financeira fora do escopo.");
  const ids = cobrancas.map((c) => c.id);
  const linhas = await tx.$queryRaw<{ cobrancaId: string; recebido: bigint; obrigacao: bigint }[]>`
  SELECT c.id AS "cobrancaId",obrigacao_liquida_cobranca(c.id) AS obrigacao,
  COALESCE((SELECT sum(recebido_liquido_alocacao(a.id)) FROM "AlocacaoPagamento" a WHERE a."cobrancaId"=c.id),0)::bigint recebido
  FROM "Cobranca" c WHERE c.id IN (${Prisma.join(ids)}) AND c."clinicaId"=${ator.clinicaId}::uuid`;
  const valores = new Map(linhas.map((l) => [l.cobrancaId, Number(l.recebido)]));
  const cancelados = new Set(
    (
      await tx.cancelamentoCobranca.findMany({
        where: { clinicaId: ator.clinicaId, cobrancaId: { in: ids } },
        select: { cobrancaId: true },
      })
    ).map((c) => c.cobrancaId),
  );
  return {
    hoje,
    saldos: new Map(
      cobrancas.map((c) => [
        c.id,
        derivarSaldoCobranca({
          liquidoCentavos: Number(
            linhas.find((l) => l.cobrancaId === c.id)?.obrigacao ?? c.liquidoCentavos,
          ),
          recebidoCentavos: valores.get(c.id) ?? 0,
          vencimento: c.vencimento.toISOString().slice(0, 10),
          hoje,
          cancelado: cancelados.has(c.id),
        }),
      ]),
    ),
  };
}
