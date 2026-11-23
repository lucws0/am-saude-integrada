import { createHash } from "node:crypto";
import type {
  Prisma,
  PrismaClient,
  ComposicaoRateioMensalidade,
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
  aprovarComposicaoMensalSchema,
  simularComposicaoMensalSchema,
  consultarComposicaoMensalSchema,
  historicoComposicaoMensalSchema,
  snapshotComposicaoMensalSchema,
  ConflitoComposicaoMensal,
} from "../../domain/repasses/composicao-mensal";
import { calcularComposicaoMensal } from "../../domain/repasses/condicoes-mensais";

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
  tx.composicaoRateioMensalidade.findFirst({
    where: { clinicaId, cobrancaId },
    orderBy: { versao: "desc" },
  });
function publica(p: ComposicaoRateioMensalidade) {
  return {
    id: p.id,
    cobrancaId: p.cobrancaId,
    versao: p.versao,
    anteriorId: p.anteriorId,
    politicaId: p.politicaId,
    condicoesId: p.condicoesId,
    snapshot: snapshotComposicaoMensalSchema.parse(p.snapshot),
    referenciaValidacao: p.referenciaValidacao,
    criadoEm: p.criadoEm.toISOString(),
    integracaoOperacional: false as const,
  };
}
async function montar(
  tx: Tx,
  ator: Solicitante,
  cobrancaId: string,
  condicoesId: string,
  unidades: Prisma.InputJsonValue,
) {
  const [{ snapshot }] = await tx.$queryRaw<
    { snapshot: Prisma.JsonValue }[]
  >`SELECT montar_composicao_rateio_mensal(${ator.clinicaId}::uuid,${cobrancaId}::uuid,${condicoesId}::uuid,${JSON.stringify(unidades)}::jsonb) snapshot`;
  calcularComposicaoMensal(snapshot);
  return snapshotComposicaoMensalSchema.parse(snapshot);
}
export function criarGestaoComposicoesMensais(banco: PrismaClient) {
  return {
    simular: (ator: Solicitante, entrada: unknown) =>
      banco.$transaction(
        async (tx) => {
          await preparar(tx, ator, false);
          const d = simularComposicaoMensalSchema.parse(entrada);
          const fontes = await conferirFontesRateioNaTransacao(tx, ator, {
            cobrancaId: d.cobrancaId,
          });
          if (
            fontes.modalidade !== "mensalidade" ||
            fontes.restricoes.length ||
            !fontes.politica ||
            fontes.fonte?.modalidade !== "mensalidade" ||
            !fontes.fonte.condicoesMensais
          )
            throw new ConflitoComposicaoMensal("FONTE", "Fontes bloqueadas. Confira a composição.");
          const anterior = await ultima(tx, ator.clinicaId, d.cobrancaId);
          const snapshot = await montar(
            tx,
            ator,
            d.cobrancaId,
            fontes.fonte.condicoesMensais.id,
            d.unidades,
          );
          return {
            snapshot,
            anteriorId: anterior?.id ?? null,
            fonteConferida: fontes.fonteHash,
            calculo: calcularComposicaoMensal(snapshot),
            integracaoOperacional: false as const,
          };
        },
        { timeout: 20000 },
      ),
    conferir: (ator: Solicitante, entrada: unknown) =>
      banco.$transaction(
        async (tx) => {
          await preparar(tx, ator, false);
          const d = consultarComposicaoMensalSchema.parse(entrada);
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
          const d = aprovarComposicaoMensalSchema.parse(entrada);
          const pedidoHash = createHash("sha256").update(JSON.stringify(d)).digest("hex");
          const existente = await tx.composicaoRateioMensalidade.findUnique({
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
              throw new ConflitoComposicaoMensal(
                "PEDIDO_DIVERGENTE",
                "Esta solicitação já foi usada com outros dados.",
              );
            // Replay preserva o original, inclusive após mudanças nas fontes ou nova revisão.
            return {
              ...publica(existente),
              calculo: calcularComposicaoMensal(existente.snapshot),
              reutilizado: true,
            };
          }
          const fontes = await conferirFontesRateioNaTransacao(tx, ator, {
            cobrancaId: d.cobrancaId,
          });
          if (
            fontes.modalidade !== "mensalidade" ||
            fontes.fonte?.modalidade !== "mensalidade" ||
            !fontes.fonte.condicoesMensais ||
            fontes.restricoes.length ||
            !fontes.politica ||
            fontes.fonteHash !== d.fonteConferida
          )
            throw new ConflitoComposicaoMensal(
              "FONTE",
              "Fontes alteradas ou bloqueadas. Confira novamente a composição.",
            );
          const anterior = await ultima(tx, ator.clinicaId, d.cobrancaId);
          if (d.anteriorId !== (anterior?.id ?? null))
            throw new ConflitoComposicaoMensal(
              "REVISAO",
              "A composição anterior mudou. Confira novamente.",
            );
          if (anterior?.versao === 2147483647)
            throw new ConflitoComposicaoMensal(
              "LIMITE_VERSAO",
              "O histórico exige tratamento específico.",
            );
          const snapshot = await montar(
            tx,
            ator,
            d.cobrancaId,
            fontes.fonte.condicoesMensais.id,
            d.unidades,
          );
          const [{ assinatura, fonteHash }] = await tx.$queryRaw<
            { assinatura: string; fonteHash: string }[]
          >`SELECT assinatura_composicao_rateio_mensal(${JSON.stringify(snapshot)}::jsonb) assinatura, assinatura_fonte_composicao_mensal(${ator.clinicaId}::uuid,${d.cobrancaId}::uuid) AS "fonteHash"`;
          if (anterior?.assinatura === assinatura)
            throw new ConflitoComposicaoMensal(
              "SEM_ALTERACAO",
              "A composição conferida já está registrada.",
            );

          const p = await tx.composicaoRateioMensalidade.create({
            data: {
              clinicaId: ator.clinicaId,
              cobrancaId: d.cobrancaId,
              politicaId: fontes.politica.id,
              condicoesId: fontes.fonte.condicoesMensais.id,
              versao: (anterior?.versao ?? 0) + 1,
              anteriorId: d.anteriorId,
              decisoes: d.unidades,
              snapshot: snapshot as Prisma.InputJsonValue,
              fonteHash,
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
                recurso: "composicao_rateio_mensal",
                registroId: p.id,
                acao: "criar",
                correlacaoId: d.chavePedido,
              },
            });
          } catch {
            throw new AuditoriaFinanceiraIndisponivel();
          }
          return { ...publica(p), calculo: calcularComposicaoMensal(snapshot), reutilizado: false };
        },
        { timeout: 20000 },
      ),
    historico: (ator: Solicitante, entrada: unknown) =>
      banco.$transaction(
        async (tx) => {
          await preparar(tx, ator, false);
          const d = historicoComposicaoMensalSchema.parse(entrada);
          if (
            !(await tx.cobranca.findFirst({
              where: { id: d.cobrancaId, clinicaId: ator.clinicaId },
              select: { id: true },
            }))
          )
            throw new AcessoNegado();
          if (
            d.depois &&
            !(await tx.composicaoRateioMensalidade.findFirst({
              where: { clinicaId: ator.clinicaId, cobrancaId: d.cobrancaId, versao: d.depois },
              select: { id: true },
            }))
          )
            throw new AcessoNegado();
          const linhas = await tx.composicaoRateioMensalidade.findMany({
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
