import { createHash } from "node:crypto";
import type {
  Prisma,
  PrismaClient,
  PoliticaRateioRepasse,
} from "../../../../shared/database/generated/prisma/client";
import {
  autorizar,
  carregarSujeito,
  type Solicitante,
} from "../../../../shared/auth/policies/servidor";
import { AcessoNegado } from "../../../../shared/auth/policies/erros";
import { travarRazao } from "../recebiveis";
import { AuditoriaFinanceiraIndisponivel } from "../precos";
import {
  aprovarPoliticaRateioSchema,
  consultarPoliticaRateioSchema,
  historicoPoliticaRateioSchema,
  ConflitoPoliticaRateio,
} from "../../domain/repasses/politica";
type Tx = Prisma.TransactionClient;
function publica(p: PoliticaRateioRepasse) {
  return {
    id: p.id,
    modalidade: p.modalidade,
    versao: p.versao,
    anteriorId: p.anteriorId,
    regras: p.regras,
    referenciaValidacao: p.referenciaValidacao,
    criadoEm: p.criadoEm.toISOString(),
    integracaoOperacional: false as const,
  };
}
async function acesso(tx: Tx, ator: Solicitante, escrita: boolean) {
  await autorizar(tx, ator, "financeiro", escrita ? "alterar" : "ler");
  if (escrita && !(await carregarSujeito(tx, ator)).perfis.includes("admin"))
    throw new AcessoNegado();
}
async function preparar(tx: Tx, ator: Solicitante, escrita: boolean) {
  await acesso(tx, ator, escrita);
  await travarRazao(tx, ator.clinicaId);
  await acesso(tx, ator, escrita);
}
const ultima = (tx: Tx, clinicaId: string, modalidade: string) =>
  tx.politicaRateioRepasse.findFirst({
    where: { clinicaId, modalidade },
    orderBy: { versao: "desc" },
  });
/** Registro da declaração administrativa de validação; não ativa rateio no faturamento. */
export function criarGestaoPoliticasRateio(banco: PrismaClient) {
  return {
    conferir: (ator: Solicitante, entrada: unknown) =>
      banco.$transaction(
        async (tx) => {
          await preparar(tx, ator, false);
          const d = consultarPoliticaRateioSchema.parse(entrada),
            p = await ultima(tx, ator.clinicaId, d.modalidade);
          return {
            modalidade: d.modalidade,
            ultima: p ? publica(p) : null,
            integracaoOperacional: false as const,
          };
        },
        { timeout: 20000 },
      ),
    aprovar: (ator: Solicitante, entrada: unknown) =>
      banco.$transaction(
        async (tx) => {
          await preparar(tx, ator, true);
          const d = aprovarPoliticaRateioSchema.parse(entrada),
            pedidoHash = createHash("sha256").update(JSON.stringify(d)).digest("hex");
          const existente = await tx.politicaRateioRepasse.findUnique({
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
              throw new ConflitoPoliticaRateio(
                "PEDIDO_DIVERGENTE",
                "Esta solicitação já foi usada com outros dados.",
              );
            return { ...publica(existente), reutilizado: true };
          }
          const anterior = await ultima(tx, ator.clinicaId, d.modalidade);
          if (d.anteriorId !== (anterior?.id ?? null))
            throw new ConflitoPoliticaRateio(
              "CONFERENCIA",
              "A política anterior mudou. Confira novamente antes de aprovar.",
            );
          const [{ assinatura }] = await tx.$queryRaw<
            { assinatura: string }[]
          >`SELECT assinatura_politica_rateio_repasse(${d.modalidade}::varchar,${JSON.stringify(d.regras)}::jsonb,${d.referenciaValidacao}::text) assinatura`;
          if (
            await tx.politicaRateioRepasse.findFirst({
              where: {
                clinicaId: ator.clinicaId,
                modalidade: d.modalidade,
                conteudoHash: assinatura,
              },
              select: { id: true },
            })
          )
            throw new ConflitoPoliticaRateio(
              "SEM_ALTERACAO",
              "A mesma validação e regras já estão registradas.",
            );
          if (anterior?.versao === 2147483647)
            throw new ConflitoPoliticaRateio(
              "LIMITE_VERSAO",
              "O histórico da política exige tratamento específico.",
            );
          const p = await tx.politicaRateioRepasse.create({
            data: {
              clinicaId: ator.clinicaId,
              modalidade: d.modalidade,
              versao: (anterior?.versao ?? 0) + 1,
              anteriorId: d.anteriorId,
              regras: d.regras,
              referenciaValidacao: d.referenciaValidacao,
              confirmarAprovacao: d.confirmarAprovacao,
              conteudoHash: assinatura,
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
                recurso: "politica_rateio_repasse",
                registroId: p.id,
                acao: "criar",
                correlacaoId: d.chavePedido,
              },
            });
          } catch {
            throw new AuditoriaFinanceiraIndisponivel();
          }
          return { ...publica(p), reutilizado: false };
        },
        { timeout: 20000 },
      ),
    historico: (ator: Solicitante, entrada: unknown) =>
      banco.$transaction(
        async (tx) => {
          await preparar(tx, ator, false);
          const d = historicoPoliticaRateioSchema.parse(entrada);
          if (
            d.depois &&
            !(await tx.politicaRateioRepasse.findFirst({
              where: { clinicaId: ator.clinicaId, modalidade: d.modalidade, versao: d.depois },
              select: { id: true },
            }))
          )
            throw new AcessoNegado();
          const linhas = await tx.politicaRateioRepasse.findMany({
            where: {
              clinicaId: ator.clinicaId,
              modalidade: d.modalidade,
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
