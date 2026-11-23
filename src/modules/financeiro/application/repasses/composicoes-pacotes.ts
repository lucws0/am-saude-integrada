import { createHash } from "node:crypto";
import type {
  Prisma,
  PrismaClient,
  ComposicaoRateioPacote,
} from "../../../../shared/database/generated/prisma/client";
import {
  autorizar,
  carregarSujeito,
  type Solicitante,
} from "../../../../shared/auth/policies/servidor";
import { AcessoNegado } from "../../../../shared/auth/policies/erros";
import { travarRazao } from "../recebiveis";
import { AuditoriaFinanceiraIndisponivel } from "../precos";
import { conferirFontesRateioNaTransacao } from "./fontes-rateio";
import {
  aprovarComposicaoPacoteSchema,
  simularComposicaoPacoteSchema,
  consultarComposicaoPacoteSchema,
  historicoComposicaoPacoteSchema,
  snapshotComposicaoPacoteSchema,
  calcularComposicaoPacote,
  entradaRateioComposicaoPacote,
  ConflitoComposicaoPacote,
} from "../../domain/repasses/composicao-pacote";
import { compararRevisaoRateio } from "../../domain/repasses/revisao";

type Tx = Prisma.TransactionClient;
async function preparar(tx: Tx, ator: Solicitante, escrita: boolean) {
  const acesso = async () => {
    await autorizar(tx, ator, "financeiro", escrita ? "alterar" : "ler");
    if (escrita && !(await carregarSujeito(tx, ator)).perfis.includes("admin"))
      throw new AcessoNegado();
  };
  await acesso();
  await travarRazao(tx, ator.clinicaId);
  await acesso();
}
const ultima = (tx: Tx, clinicaId: string, cobrancaId: string) =>
  tx.composicaoRateioPacote.findFirst({
    where: { clinicaId, cobrancaId },
    orderBy: { versao: "desc" },
  });
function publica(p: ComposicaoRateioPacote) {
  return {
    id: p.id,
    cobrancaId: p.cobrancaId,
    versao: p.versao,
    anteriorId: p.anteriorId,
    politicaId: p.politicaId,
    snapshot: snapshotComposicaoPacoteSchema.parse(p.snapshot),
    referenciaValidacao: p.referenciaValidacao,
    criadoEm: p.criadoEm.toISOString(),
    integracaoOperacional: false as const,
  };
}
/** Compara composições no recebido atual; não é lançamento, pagamento ou saldo de repasse. */
function comparacao(anterior: ComposicaoRateioPacote | null, atual: unknown) {
  if (!anterior) return null;
  const s = snapshotComposicaoPacoteSchema.parse(atual);
  return compararRevisaoRateio({
    anterior: entradaRateioComposicaoPacote(anterior.snapshot, s.recebidoCentavos),
    atual: entradaRateioComposicaoPacote(s),
  });
}
async function montar(
  tx: Tx,
  ator: Solicitante,
  cobrancaId: string,
  politicaId: string,
  unidades: Prisma.InputJsonValue,
) {
  const [{ snapshot }] = await tx.$queryRaw<
    { snapshot: Prisma.JsonValue }[]
  >`SELECT montar_composicao_rateio_pacote(${ator.clinicaId}::uuid,${cobrancaId}::uuid,${politicaId}::uuid,${JSON.stringify(unidades)}::jsonb) snapshot`;
  calcularComposicaoPacote(snapshot);
  return snapshotComposicaoPacoteSchema.parse(snapshot);
}
export function criarGestaoComposicoesPacotes(banco: PrismaClient) {
  return {
    simular: (ator: Solicitante, entrada: unknown) =>
      banco.$transaction(
        async (tx) => {
          await preparar(tx, ator, false);
          const d = simularComposicaoPacoteSchema.parse(entrada);
          const fontes = await conferirFontesRateioNaTransacao(tx, ator, {
            cobrancaId: d.cobrancaId,
          });
          if (fontes.modalidade !== "pacote" || fontes.restricoes.length || !fontes.politica)
            throw new ConflitoComposicaoPacote("FONTE", "Fontes bloqueadas. Confira a composição.");
          const anterior = await ultima(tx, ator.clinicaId, d.cobrancaId);
          const snapshot = await montar(tx, ator, d.cobrancaId, fontes.politica.id, d.unidades);
          return {
            snapshot,
            anteriorId: anterior?.id ?? null,
            fonteConferida: fontes.fonteHash,
            comparacao: comparacao(anterior, snapshot),
            integracaoOperacional: false as const,
          };
        },
        { timeout: 20000 },
      ),
    conferir: (ator: Solicitante, entrada: unknown) =>
      banco.$transaction(
        async (tx) => {
          await preparar(tx, ator, false);
          const d = consultarComposicaoPacoteSchema.parse(entrada);
          const fontes = await conferirFontesRateioNaTransacao(tx, ator, d);
          const anterior = await ultima(tx, ator.clinicaId, d.cobrancaId);
          return { fontes, ultima: anterior ? publica(anterior) : null };
        },
        { timeout: 20000 },
      ),
    aprovar: (ator: Solicitante, entrada: unknown) =>
      banco.$transaction(
        async (tx) => {
          await preparar(tx, ator, true);
          const d = aprovarComposicaoPacoteSchema.parse(entrada);
          const pedidoHash = createHash("sha256").update(JSON.stringify(d)).digest("hex");
          const existente = await tx.composicaoRateioPacote.findUnique({
            where: {
              clinicaId_autorId_chavePedido: {
                clinicaId: ator.clinicaId,
                autorId: ator.id,
                chavePedido: d.chavePedido,
              },
            },
          });
          if (existente) {
            if (existente.pedidoHash !== pedidoHash)
              throw new ConflitoComposicaoPacote(
                "PEDIDO_DIVERGENTE",
                "Esta solicitação já foi usada com outros dados.",
              );
            // Replay preserva o original, inclusive após mudanças nas fontes ou nova revisão.
            const anterior = existente.anteriorId
              ? await tx.composicaoRateioPacote.findFirstOrThrow({
                  where: {
                    id: existente.anteriorId,
                    clinicaId: ator.clinicaId,
                    cobrancaId: existente.cobrancaId,
                  },
                })
              : null;
            return {
              ...publica(existente),
              comparacao: comparacao(anterior, existente.snapshot),
              reutilizado: true,
            };
          }
          const fontes = await conferirFontesRateioNaTransacao(tx, ator, {
            cobrancaId: d.cobrancaId,
          });
          if (
            fontes.modalidade !== "pacote" ||
            fontes.restricoes.length ||
            !fontes.politica ||
            fontes.fonteHash !== d.fonteConferida
          )
            throw new ConflitoComposicaoPacote(
              "FONTE",
              "Fontes alteradas ou bloqueadas. Confira novamente a composição.",
            );
          const anterior = await ultima(tx, ator.clinicaId, d.cobrancaId);
          if (d.anteriorId !== (anterior?.id ?? null))
            throw new ConflitoComposicaoPacote(
              "REVISAO",
              "A composição anterior mudou. Confira novamente.",
            );
          if (anterior?.versao === 2147483647)
            throw new ConflitoComposicaoPacote(
              "LIMITE_VERSAO",
              "O histórico exige tratamento específico.",
            );
          const snapshot = await montar(tx, ator, d.cobrancaId, fontes.politica.id, d.unidades);
          const [{ assinatura }] = await tx.$queryRaw<
            { assinatura: string }[]
          >`SELECT assinatura_composicao_rateio_pacote(${JSON.stringify(snapshot)}::jsonb) assinatura`;
          if (anterior?.assinatura === assinatura)
            throw new ConflitoComposicaoPacote(
              "SEM_ALTERACAO",
              "A composição conferida já está registrada.",
            );
          const diferenca = comparacao(anterior, snapshot);
          const p = await tx.composicaoRateioPacote.create({
            data: {
              clinicaId: ator.clinicaId,
              cobrancaId: d.cobrancaId,
              politicaId: fontes.politica.id,
              versao: (anterior?.versao ?? 0) + 1,
              anteriorId: d.anteriorId,
              decisoes: d.unidades,
              snapshot: snapshot as Prisma.InputJsonValue,
              fonteHash: d.fonteConferida,
              assinatura,
              referenciaValidacao: d.referenciaValidacao,
              confirmarAprovacao: true,
              autorId: ator.id,
              chavePedido: d.chavePedido,
              pedidoHash,
            },
          });
          try {
            await tx.eventoFinanceiro.create({
              data: {
                clinicaId: ator.clinicaId,
                atorId: ator.id,
                recurso: "composicao_rateio_pacote",
                registroId: p.id,
                acao: "criar",
                correlacaoId: d.chavePedido,
              },
            });
          } catch {
            throw new AuditoriaFinanceiraIndisponivel();
          }
          return { ...publica(p), comparacao: diferenca, reutilizado: false };
        },
        { timeout: 20000 },
      ),
    historico: (ator: Solicitante, entrada: unknown) =>
      banco.$transaction(
        async (tx) => {
          await preparar(tx, ator, false);
          const d = historicoComposicaoPacoteSchema.parse(entrada);
          if (
            !(await tx.cobranca.findFirst({
              where: { id: d.cobrancaId, clinicaId: ator.clinicaId },
              select: { id: true },
            }))
          )
            throw new AcessoNegado();
          if (
            d.depois &&
            !(await tx.composicaoRateioPacote.findFirst({
              where: { clinicaId: ator.clinicaId, cobrancaId: d.cobrancaId, versao: d.depois },
              select: { id: true },
            }))
          )
            throw new AcessoNegado();
          const linhas = await tx.composicaoRateioPacote.findMany({
            where: {
              clinicaId: ator.clinicaId,
              cobrancaId: d.cobrancaId,
              ...(d.depois ? { versao: { lt: d.depois } } : {}),
            },
            orderBy: { versao: "desc" },
            take: 21,
          });
          return {
            itens: linhas.slice(0, 20).map(publica),
            proximo: linhas.length > 20 ? linhas[19].versao : null,
          };
        },
        { timeout: 20000 },
      ),
  };
}
