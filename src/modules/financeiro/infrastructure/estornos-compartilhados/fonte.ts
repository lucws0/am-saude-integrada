import type { Prisma } from "../../../../shared/database/generated/prisma/client";
import { AcessoNegado } from "../../../../shared/auth/policies/erros";
import type { Solicitante } from "../../../../shared/auth/policies/servidor";
import type { Fonte } from "../../domain/estornos-compartilhados/plano";

/** Sem LIMIT: uma conferência nunca representa apenas a primeira página de alocações. */
export async function conferirFonte(
  tx: Prisma.TransactionClient,
  ator: Solicitante,
  pagamentoId: string,
): Promise<Fonte> {
  const p = await tx.pagamento.findFirst({ where: { id: pagamentoId, clinicaId: ator.clinicaId } });
  if (!p) throw new AcessoNegado();
  const alocacoes = await tx.alocacaoPagamento.findMany({
    where: { pagamentoId },
    orderBy: { id: "asc" },
  });
  const ids = alocacoes.map((a) => a.cobrancaId);
  const cobrancas = await tx.cobranca.findMany({
    where: { id: { in: ids }, clinicaId: ator.clinicaId },
    orderBy: { id: "asc" },
  });
  if (cobrancas.length !== ids.length) throw new AcessoNegado();
  const alocacoesRelacionadas = await tx.alocacaoPagamento.findMany({
    where: { cobrancaId: { in: ids } },
    orderBy: { id: "asc" },
  });
  const pagamentosRelacionados = await tx.pagamento.findMany({
    where: {
      id: { in: alocacoesRelacionadas.map((a) => a.pagamentoId) },
      clinicaId: ator.clinicaId,
    },
    orderBy: { id: "asc" },
  });
  if (
    pagamentosRelacionados.length !== new Set(alocacoesRelacionadas.map((a) => a.pagamentoId)).size
  )
    throw new AcessoNegado();
  const estornosRelacionados = await tx.estornoPagamento.findMany({
    where: {
      pagamentoId: { in: pagamentosRelacionados.map((p) => p.id) },
      clinicaId: ator.clinicaId,
    },
    orderBy: { id: "asc" },
  });
  const reversoes = await tx.$queryRaw<
    { alocacaoId: string; valorCentavos: number }[]
  >`SELECT "alocacaoId","valorCentavos" FROM "ReversaoAlocacaoPagamento" WHERE "clinicaId"=${ator.clinicaId}::uuid AND "pagamentoId" IN (SELECT "pagamentoId" FROM "AlocacaoPagamento" WHERE "cobrancaId" IN (SELECT "cobrancaId" FROM "AlocacaoPagamento" WHERE "pagamentoId"=${pagamentoId}::uuid)) ORDER BY id`;
  const estornos = await tx.estornoPagamento.findMany({
    where: { pagamentoId, clinicaId: ator.clinicaId },
    orderBy: { id: "asc" },
  });
  const itens = await tx.itemCobranca.findMany({
    where: { cobrancaId: { in: ids } },
    orderBy: { id: "asc" },
  });
  const pacotes = await tx.pacote.findMany({
    where: { clinicaId: ator.clinicaId, itemCobrancaId: { in: itens.map((i) => i.id) } },
    orderBy: { id: "asc" },
  });
  const movimentos = await tx.movimentoPacote.findMany({
    where: { clinicaId: ator.clinicaId, pacoteId: { in: pacotes.map((p) => p.id) } },
    orderBy: [{ pacoteId: "asc" }, { sequencia: "asc" }],
  });
  const recibos = await tx.reciboPagamento.findMany({
    where: { pagamentoId, clinicaId: ator.clinicaId },
    select: { id: true, numero: true },
    orderBy: { id: "asc" },
  });
  const documentos = await tx.documentoRecibo.findMany({
    where: { pagamentoId, clinicaId: ator.clinicaId },
    select: { id: true, fonteHash: true, originalHash: true, pdfHash: true },
    orderBy: { id: "asc" },
  });
  // Inclui modalidades novas de repasse sem depender de nomes de delegates gerados.
  const modalidades = {
    composicoesPacote: await tx.composicaoRateioPacote.findMany({
      where: { clinicaId: ator.clinicaId, cobrancaId: { in: ids } },
      orderBy: { id: "asc" },
    }),
    apuracoesPacote: await tx.apuracaoRateioPacote.findMany({
      where: { clinicaId: ator.clinicaId, cobrancaId: { in: ids } },
      orderBy: { id: "asc" },
    }),
    composicoesMensais: await tx.composicaoRateioMensalidade.findMany({
      where: { clinicaId: ator.clinicaId, cobrancaId: { in: ids } },
      orderBy: { id: "asc" },
    }),
    apuracoesMensais: await tx.apuracaoRateioMensalidade.findMany({
      where: { clinicaId: ator.clinicaId, cobrancaId: { in: ids } },
      orderBy: { id: "asc" },
    }),
  };
  const repasses = await tx.$queryRaw<{ fonte: unknown }[]>`SELECT jsonb_build_object(
    'avulsos', COALESCE((SELECT jsonb_agg(to_jsonb(a) ORDER BY a.id) FROM "ApuracaoRepasse" a WHERE a."clinicaId"=${ator.clinicaId}::uuid AND a."cobrancaId" IN (SELECT "cobrancaId" FROM "AlocacaoPagamento" WHERE "pagamentoId"=${pagamentoId}::uuid)), '[]'::jsonb),
    'liquidacoes', COALESCE((SELECT jsonb_agg(to_jsonb(l) ORDER BY l.id) FROM "LiquidacaoRepasse" l WHERE l."clinicaId"=${ator.clinicaId}::uuid AND EXISTS (SELECT 1 FROM jsonb_array_elements(l.itens) item WHERE item->>'cobrancaId' IN (SELECT "cobrancaId"::text FROM "AlocacaoPagamento" WHERE "pagamentoId"=${pagamentoId}::uuid))), '[]'::jsonb)) fonte`;
  return {
    pagamentoId,
    valorCentavos: p.valorCentavos,
    estornado: estornos.length > 0,
    alocacoes: alocacoes.map((a) => ({
      id: a.id,
      cobrancaId: a.cobrancaId,
      valorCentavos: a.valorCentavos,
      estornadoCentavos: estornos.length
        ? a.valorCentavos
        : reversoes.filter((r) => r.alocacaoId === a.id).reduce((s, r) => s + r.valorCentavos, 0),
    })),
    evidencias: {
      cobrancas: cobrancas.map((c) => ({ ...c, emissaoTx: c.emissaoTx.toString() })),
      alocacoesRelacionadas,
      pagamentosRelacionados,
      estornosRelacionados,
      reversoes,
      itens,
      estornos,
      pacotes,
      movimentos,
      recibos: recibos.map((r) => ({ ...r, numero: r.numero.toString() })),
      documentos,
      modalidades,
      repasses,
    },
  };
}
