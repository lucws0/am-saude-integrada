import type { Prisma } from "../../../../shared/database/generated/prisma/client";
import type { Solicitante } from "../../../../shared/auth/policies/servidor";
import { AcessoNegado } from "../../../../shared/auth/policies/erros";
import { saldoUnidadesPacote } from "../creditos-pacotes";
import {
  ConflitoRessarcimento,
  hashConteudo,
  limitesRessarcimento,
} from "../../domain/ressarcimentos-pacotes/contratos";

/** Somente projeções administrativas. Todas as fontes são reconsultadas sob lock do razão. */
export async function carregarFontes(
  tx: Prisma.TransactionClient,
  ator: Solicitante,
  pacoteId: string,
) {
  const pacote = await tx.pacote.findFirst({ where: { id: pacoteId, clinicaId: ator.clinicaId } });
  if (!pacote) throw new AcessoNegado();
  const item = await tx.itemCobranca.findUniqueOrThrow({ where: { id: pacote.itemCobrancaId } });
  const cobranca = await tx.cobranca.findFirst({
    where: { id: item.cobrancaId, clinicaId: ator.clinicaId },
  });
  if (!cobranca) throw new AcessoNegado();
  const movimentos = await tx.movimentoPacote.findMany({
    where: { pacoteId, clinicaId: ator.clinicaId },
    orderBy: { sequencia: "asc" },
    take: 1001,
    select: { id: true, sequencia: true, tipo: true, sessaoId: true, ajusteId: true },
  });
  const recebimentos = await tx.$queryRaw<
    {
      sourceId: string;
      pagamentoId: string;
      valorCentavos: number;
      valorPagamentoCentavos: number;
      recebidoLiquidoCentavos: bigint;
      metodo: string;
      recebidoEm: string;
      estornoId: string | null;
    }[]
  >`
    SELECT a.id AS "sourceId",p.id AS "pagamentoId",a."valorCentavos",p."valorCentavos" AS "valorPagamentoCentavos",recebido_liquido_alocacao(a.id) AS "recebidoLiquidoCentavos",p.metodo,p."recebidoEm"::text AS "recebidoEm",e.id AS "estornoId"
    FROM "AlocacaoPagamento" a JOIN "Pagamento" p ON p.id=a."pagamentoId" AND p."clinicaId"=${ator.clinicaId}::uuid
    LEFT JOIN "EstornoPagamento" e ON e."pagamentoId"=p.id AND e."clinicaId"=p."clinicaId"
    WHERE a."cobrancaId"=${cobranca.id}::uuid ORDER BY a.id LIMIT 1001`;
  const composicoes = await tx.composicaoRateioPacote.findMany({
    where: { clinicaId: ator.clinicaId, cobrancaId: cobranca.id },
    orderBy: { versao: "asc" },
    take: 1001,
    select: {
      id: true,
      versao: true,
      politicaId: true,
      fonteHash: true,
      assinatura: true,
      decisoes: true,
      snapshot: true,
    },
  });
  const apuracoes = await tx.apuracaoRateioPacote.findMany({
    where: { clinicaId: ator.clinicaId, cobrancaId: cobranca.id },
    orderBy: { versao: "asc" },
    take: 1001,
    select: {
      id: true,
      versao: true,
      composicaoId: true,
      transicao: true,
      assinaturaConferida: true,
    },
  });
  // Escopo por cobrança dentro dos itens da liquidação, incluindo compensações sem desembolso.
  const liquidacoes = await tx.$queryRaw<
    {
      id: string;
      versao: number;
      itens: Prisma.JsonValue;
      valorCentavos: number;
      despesaId: string | null;
      liquidacaoDespesaId: string | null;
      assinaturaConferida: string;
    }[]
  >`
    SELECT l.id,l.versao,l.itens,l."valorCentavos",l."despesaId",l."liquidacaoDespesaId",l."assinaturaConferida"
    FROM "LiquidacaoRepasse" l WHERE l."clinicaId"=${ator.clinicaId}::uuid
      AND l.itens @> ${JSON.stringify([{ cobrancaId: cobranca.id }])}::jsonb
    ORDER BY l.id LIMIT 1001`;
  if ([movimentos, recebimentos, composicoes, apuracoes, liquidacoes].some((a) => a.length > 1000))
    throw new ConflitoRessarcimento(
      "FONTE_EXCEDE_LIMITE",
      "Histórico excede o limite de conferência assistida; exige conciliação específica.",
    );
  const contrato = {
    id: pacote.id,
    clinicaId: pacote.clinicaId,
    pacienteId: pacote.pacienteId,
    servicoId: pacote.servicoId,
    profissionalId: pacote.profissionalId,
    quantidade: pacote.quantidade,
    iniciaEm: pacote.iniciaEm.toISOString().slice(0, 10),
    validadeAte: pacote.validadeAte?.toISOString().slice(0, 10) ?? null,
  };
  const unidades = await saldoUnidadesPacote(tx, pacote);
  const itensCobranca = await tx.itemCobranca.count({ where: { cobrancaId: cobranca.id } });
  const cancelamento = await tx.cancelamentoCobranca.findFirst({
    where: { cobrancaId: cobranca.id, clinicaId: ator.clinicaId },
    select: { id: true },
  });
  const recebido = recebimentos
    .filter((r) => !r.estornoId)
    .reduce((s, r) => s + BigInt(r.recebidoLiquidoCentavos), 0n);
  if (recebido > BigInt(Number.MAX_SAFE_INTEGER))
    throw new ConflitoRessarcimento(
      "VALOR_INCOMPATIVEL",
      "Total recebido fora do intervalo suportado.",
    );
  const limites = limitesRessarcimento({
    liquidoVendaCentavos: cobranca.liquidoCentavos,
    recebidoNaoEstornadoCentavos: Number(recebido),
    itensCobranca,
    reservadas: unidades.reservadas,
    historicoConsumo: unidades.historicoConsumo,
    possuiRepasses: !!(composicoes.length || apuracoes.length || liquidacoes.length),
    cobrancaCancelada: !!cancelamento,
  });
  const fonte = {
    versaoContrato: 1,
    contrato,
    venda: {
      cobrancaId: cobranca.id,
      itemCobrancaId: item.id,
      snapshotPrecoId: item.snapshotPrecoId,
      brutoCentavos: cobranca.brutoCentavos,
      descontoCentavos: cobranca.descontoCentavos,
      liquidoCentavos: cobranca.liquidoCentavos,
      itensCobranca,
      cancelamentoId: cancelamento?.id ?? null,
    },
    movimentos,
    unidades,
    recebimentos: recebimentos.map((r) => ({
      ...r,
      recebidoLiquidoCentavos: Number(r.recebidoLiquidoCentavos),
    })),
    repasses: { composicoes, apuracoes, liquidacoes },
    recebidoNaoEstornadoCentavos: Number(recebido),
    limites,
  };
  return { ...fonte, fonteHash: hashConteudo(fonte) };
}
export type ConferenciaRessarcimento = Awaited<ReturnType<typeof carregarFontes>>;
