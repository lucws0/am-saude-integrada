import { z } from "zod";
import type { Prisma, PrismaClient } from "../../../../shared/database/generated/prisma/client";
import { autorizar, type Solicitante } from "../../../../shared/auth/policies/servidor";
import { AcessoNegado } from "../../../../shared/auth/policies/erros";
import { travarRazao } from "../recebiveis";
import { centavosSchema, regraRepasseSchema } from "../../domain/precos";
import { apurarRepasseRecebido } from "../../domain/repasses/recebimentos";

const consulta = z.strictObject({ cobrancaId: z.uuid().transform((v) => v.toLowerCase()) });
const snapshotSchema = z.object({
  formato: z.literal(1),
  moeda: z.literal("BRL"),
  clinicaId: z.uuid(),
  profissionalId: z.uuid(),
  servicoId: z.uuid(),
  regraPrecoId: z.uuid(),
  instante: z.iso.datetime({ offset: true }),
  valorCentavos: centavosSchema,
  repasse: regraRepasseSchema,
});
export type RestricaoBaseRepasse =
  | "cobranca_cancelada"
  | "estrutura_requer_rateio"
  | "pacote_requer_politica"
  | "mensalidade_requer_politica"
  | "origem_avulsa_ausente"
  | "sessao_requer_conferencia"
  | "snapshot_incompativel"
  | "fixo_excede_base";

/** Consulta informativa. Não representa saldo liquidável ou lançamento idempotente. */
export function criarConsultaBaseRepasse(banco: PrismaClient) {
  return (ator: Solicitante, entrada: unknown) =>
    banco.$transaction((tx) => consultarBaseRepasseNaTransacao(tx, ator, entrada), {
      timeout: 20000,
    });
}
/** Composição interna: preserva autorização e ordem de locks da consulta pública. */
export async function consultarBaseRepasseNaTransacao(
  tx: Prisma.TransactionClient,
  ator: Solicitante,
  entrada: unknown,
) {
  await autorizar(tx, ator, "financeiro", "ler");
  const { cobrancaId } = consulta.parse(entrada);
  await travarRazao(tx, ator.clinicaId);
  await autorizar(tx, ator, "financeiro", "ler");
  const cobranca = await tx.cobranca.findFirst({
    where: { id: cobrancaId, clinicaId: ator.clinicaId },
    select: {
      id: true,
      pacienteId: true,
      brutoCentavos: true,
      descontoCentavos: true,
      liquidoCentavos: true,
    },
  });
  if (!cobranca) throw new AcessoNegado();
  const itens = await tx.itemCobranca.findMany({
    where: { cobrancaId },
    orderBy: { ordem: "asc" },
    take: 2,
    select: {
      id: true,
      snapshotPrecoId: true,
      competenciaMensalidadeId: true,
      quantidade: true,
      valorCentavos: true,
    },
  });
  const [soma] = await tx.$queryRaw<
    { recebido: bigint }[]
  >`SELECT COALESCE(SUM(recebido_liquido_alocacao(a.id)),0)::bigint recebido
      FROM "AlocacaoPagamento" a JOIN "Pagamento" p ON p.id=a."pagamentoId" AND p."clinicaId"=${ator.clinicaId}::uuid
      WHERE a."cobrancaId"=${cobrancaId}::uuid AND NOT EXISTS(SELECT 1 FROM "EstornoPagamento" e WHERE e."pagamentoId"=p.id AND e."clinicaId"=p."clinicaId")`;
  const recebidoCentavos = centavosSchema.parse(Number(soma.recebido));
  if (recebidoCentavos > cobranca.liquidoCentavos)
    throw new Error("Razão de recebimentos incompatível com a base.");
  const restricoes: RestricaoBaseRepasse[] = [];
  if (
    await tx.cancelamentoCobranca.findFirst({
      where: { cobrancaId, clinicaId: ator.clinicaId },
      select: { id: true },
    })
  )
    restricoes.push("cobranca_cancelada");
  const item = itens.length === 1 ? itens[0] : null;
  if (!item || item.quantidade !== 1) restricoes.push("estrutura_requer_rateio");
  if (itens.some((i) => i.competenciaMensalidadeId)) restricoes.push("mensalidade_requer_politica");
  if (
    await tx.pacote.findFirst({
      where: { clinicaId: ator.clinicaId, itemCobrancaId: { in: itens.map((i) => i.id) } },
      select: { id: true },
    })
  )
    restricoes.push("pacote_requer_politica");
  let profissionalId: string | null = null;
  let apuracao: { comissaoTotalCentavos: number; direitoRecebidoCentavos: number } | null = null;
  if (item && item.quantidade === 1 && !restricoes.length) {
    const origem = await tx.origemFaturamentoSessao.findFirst({
      where: {
        clinicaId: ator.clinicaId,
        cobrancaId,
        itemCobrancaId: item.id,
        tipo: "avulsa",
      },
      select: { sessaoId: true, versaoSessao: true },
    });
    if (!origem) restricoes.push("origem_avulsa_ausente");
    const snapshot = item.snapshotPrecoId
      ? await tx.snapshotPreco.findFirst({
          where: { id: item.snapshotPrecoId, clinicaId: ator.clinicaId },
          select: {
            id: true,
            regraPrecoId: true,
            servicoId: true,
            profissionalId: true,
            conteudo: true,
          },
        })
      : null;
    const parsed = snapshotSchema.safeParse(snapshot?.conteudo);
    const conteudo = parsed.success ? parsed.data : null;
    const snapshotValido =
      snapshot &&
      conteudo &&
      conteudo.clinicaId === ator.clinicaId &&
      conteudo.regraPrecoId === snapshot.regraPrecoId &&
      conteudo.servicoId === snapshot.servicoId &&
      conteudo.profissionalId === snapshot.profissionalId &&
      conteudo.valorCentavos === item.valorCentavos &&
      item.valorCentavos === cobranca.brutoCentavos &&
      cobranca.brutoCentavos - cobranca.descontoCentavos === cobranca.liquidoCentavos;
    if (!snapshotValido) restricoes.push("snapshot_incompativel");
    if (origem && snapshot && conteudo) {
      const sessao = await tx.sessao.findFirst({
        where: { id: origem.sessaoId, clinicaId: ator.clinicaId },
        select: {
          pacienteId: true,
          profissionalId: true,
          servicoId: true,
          inicio: true,
          status: true,
          versao: true,
        },
      });
      if (
        !sessao ||
        sessao.status !== "compareceu" ||
        sessao.versao !== origem.versaoSessao ||
        sessao.pacienteId !== cobranca.pacienteId ||
        sessao.profissionalId !== snapshot.profissionalId ||
        sessao.servicoId !== snapshot.servicoId ||
        sessao.inicio.getTime() !== Date.parse(conteudo.instante)
      )
        restricoes.push("sessao_requer_conferencia");
    }
    if (snapshotValido && conteudo) {
      profissionalId = snapshot.profissionalId;
      if (
        conteudo.repasse.tipo === "fixo" &&
        conteudo.repasse.valorCentavos > cobranca.liquidoCentavos
      )
        restricoes.push("fixo_excede_base");
      if (!restricoes.length) {
        const r = apurarRepasseRecebido({
          baseElegivelCentavos: cobranca.liquidoCentavos,
          regra: conteudo.repasse,
          recebidoAnteriorCentavos: 0,
          recebidoAtualCentavos: recebidoCentavos,
        });
        apuracao = {
          comissaoTotalCentavos: r.comissaoTotalCentavos,
          direitoRecebidoCentavos: r.direitoAtualCentavos,
        };
      }
    }
  }
  return {
    cobrancaId,
    itemCobrancaId: item?.id ?? null,
    profissionalId,
    valorLiquidoCobrancaCentavos: cobranca.liquidoCentavos,
    baseElegivelCentavos: apuracao ? cobranca.liquidoCentavos : null,
    recebidoCentavos,
    restricoes,
    apuracao,
    liquidacaoDisponivel: false as const,
  };
}
