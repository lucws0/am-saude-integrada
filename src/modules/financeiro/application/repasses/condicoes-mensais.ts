import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import type {
  Prisma,
  PrismaClient,
  CondicoesRepasseMensalidade,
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
  condicoesMensaisSchema,
  origemCondicoesMensaisSchema,
} from "../../domain/repasses/condicoes-mensais";
import {
  consultarDeclaracaoMensalSchema,
  simularDeclaracaoMensalSchema,
  registrarDeclaracaoMensalSchema,
  historicoDeclaracaoMensalSchema,
  ConflitoDeclaracaoMensal,
} from "../../domain/repasses/declaracao-mensal";
type Tx = Prisma.TransactionClient;
const fonteSchema = z.strictObject({
  politicaId: z.uuid(),
  versaoPolitica: z.number().int().positive(),
  origem: origemCondicoesMensaisSchema,
});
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
async function carregarFonte(tx: Tx, ator: Solicitante, cobrancaId: string) {
  if (
    !(await tx.cobranca.findFirst({
      where: { id: cobrancaId, clinicaId: ator.clinicaId },
      select: { id: true },
    }))
  )
    throw new AcessoNegado();
  const [{ fonte }] = await tx.$queryRaw<
    { fonte: Prisma.JsonValue | null }[]
  >`SELECT fonte_condicoes_repasse_mensal(${ator.clinicaId}::uuid,${cobrancaId}::uuid) fonte`;
  if (!fonte) return null;
  const dados = fonteSchema.parse(fonte);
  const [{ assinatura }] = await tx.$queryRaw<
    { assinatura: string }[]
  >`SELECT assinatura_fonte_condicoes_mensais(${JSON.stringify(fonte)}::jsonb) assinatura`;
  return { ...dados, assinatura };
}
const ultima = (tx: Tx, ator: Solicitante, cobrancaId: string) =>
  tx.condicoesRepasseMensalidade.findFirst({
    where: { clinicaId: ator.clinicaId, cobrancaId },
    orderBy: { versao: "desc" },
  });
function publica(r: CondicoesRepasseMensalidade) {
  return {
    id: r.id,
    cobrancaId: r.cobrancaId,
    competenciaId: r.competenciaId,
    politicaId: r.politicaId,
    versao: r.versao,
    anteriorId: r.anteriorId,
    condicoes: condicoesMensaisSchema.parse(r.snapshot),
    criadoEm: r.criadoEm.toISOString(),
    integracaoOperacional: false as const,
  };
}
async function montar(
  tx: Tx,
  ator: Solicitante,
  d: z.output<typeof simularDeclaracaoMensalSchema>,
  versao: number,
) {
  const [{ snapshot }] = await tx.$queryRaw<
    { snapshot: Prisma.JsonValue }[]
  >`SELECT montar_condicoes_repasse_mensal(${ator.clinicaId}::uuid,${d.cobrancaId}::uuid,${d.quantidade}::integer,${JSON.stringify(d.regra)}::jsonb,${versao}::integer,${d.referenciaFonte}::text,${d.referenciaValidacao}::text) snapshot`;
  return condicoesMensaisSchema.parse(snapshot);
}
function conferirVersao(anterior: CondicoesRepasseMensalidade | null) {
  if (anterior?.versao === 2147483647)
    throw new ConflitoDeclaracaoMensal(
      "LIMITE_VERSAO",
      "O histórico mensal exige tratamento específico.",
    );
  return (anterior?.versao ?? 0) + 1;
}
export function criarGestaoCondicoesMensais(banco: PrismaClient) {
  return {
    conferir: (ator: Solicitante, entrada: unknown) =>
      banco.$transaction(
        async (tx) => {
          await preparar(tx, ator, false);
          const d = consultarDeclaracaoMensalSchema.parse(entrada);
          const fonte = await carregarFonte(tx, ator, d.cobrancaId),
            anterior = await ultima(tx, ator, d.cobrancaId);
          return {
            fonte,
            ultima: anterior ? publica(anterior) : null,
            podeDeclarar: !!fonte && anterior?.versao !== 2147483647,
            integracaoOperacional: false as const,
          };
        },
        { timeout: 20000 },
      ),
    simular: (ator: Solicitante, entrada: unknown) =>
      banco.$transaction(
        async (tx) => {
          await preparar(tx, ator, false);
          const d = simularDeclaracaoMensalSchema.parse(entrada),
            fonte = await carregarFonte(tx, ator, d.cobrancaId);
          if (!fonte)
            throw new ConflitoDeclaracaoMensal(
              "FONTE",
              "A cobrança mensal exige fonte e política conferidas.",
            );
          const anterior = await ultima(tx, ator, d.cobrancaId);
          const condicoes = await montar(tx, ator, d, conferirVersao(anterior));
          return {
            fonteConferida: fonte.assinatura,
            anteriorId: anterior?.id ?? null,
            politicaId: fonte.politicaId,
            condicoes,
            integracaoOperacional: false as const,
          };
        },
        { timeout: 20000 },
      ),
    declarar: (ator: Solicitante, entrada: unknown) =>
      banco.$transaction(
        async (tx) => {
          await preparar(tx, ator, true);
          const d = registrarDeclaracaoMensalSchema.parse(entrada),
            pedidoHash = createHash("sha256").update(JSON.stringify(d)).digest("hex");
          const existente = await tx.condicoesRepasseMensalidade.findUnique({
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
              throw new ConflitoDeclaracaoMensal(
                "PEDIDO_DIVERGENTE",
                "A solicitação já foi usada com outros dados.",
              );
            return { ...publica(existente), reutilizado: true };
          }
          const fonte = await carregarFonte(tx, ator, d.cobrancaId);
          if (!fonte || fonte.assinatura !== d.fonteConferida)
            throw new ConflitoDeclaracaoMensal(
              "FONTE",
              "A fonte ou política mensal mudou. Confira novamente.",
            );
          const anterior = await ultima(tx, ator, d.cobrancaId);
          if (d.anteriorId !== (anterior?.id ?? null))
            throw new ConflitoDeclaracaoMensal(
              "REVISAO",
              "A declaração anterior mudou. Confira novamente.",
            );
          const snapshot = await montar(tx, ator, d, conferirVersao(anterior));
          if (
            anterior &&
            anterior.quantidade === d.quantidade &&
            isDeepStrictEqual(anterior.regra, d.regra) &&
            anterior.politicaId === fonte.politicaId &&
            anterior.referenciaFonte === d.referenciaFonte &&
            anterior.referenciaValidacao === d.referenciaValidacao
          )
            throw new ConflitoDeclaracaoMensal(
              "SEM_ALTERACAO",
              "As mesmas condições mensais já estão registradas.",
            );
          const [{ assinatura }] = await tx.$queryRaw<
            { assinatura: string }[]
          >`SELECT assinatura_condicoes_repasse_mensal(${fonte.politicaId}::uuid,${JSON.stringify(snapshot)}::jsonb) assinatura`;
          const r = await tx.condicoesRepasseMensalidade.create({
            data: {
              clinicaId: ator.clinicaId,
              cobrancaId: d.cobrancaId,
              competenciaId: fonte.origem.competenciaId,
              politicaId: fonte.politicaId,
              versao: snapshot.versao,
              anteriorId: d.anteriorId,
              quantidade: d.quantidade,
              regra: d.regra,
              referenciaFonte: d.referenciaFonte,
              referenciaValidacao: d.referenciaValidacao,
              confirmarDeclaracaoAdministrativa: true,
              fonteConferida: d.fonteConferida,
              snapshot,
              assinatura,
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
                recurso: "condicoes_repasse_mensal",
                registroId: r.id,
                acao: "criar",
                correlacaoId: d.chavePedido,
              },
            });
          } catch {
            throw new AuditoriaFinanceiraIndisponivel();
          }
          return { ...publica(r), reutilizado: false };
        },
        { timeout: 20000 },
      ),
    historico: (ator: Solicitante, entrada: unknown) =>
      banco.$transaction(
        async (tx) => {
          await preparar(tx, ator, false);
          const d = historicoDeclaracaoMensalSchema.parse(entrada);
          if (
            !(await tx.cobranca.findFirst({
              where: { id: d.cobrancaId, clinicaId: ator.clinicaId },
              select: { id: true },
            }))
          )
            throw new AcessoNegado();
          if (
            d.depois &&
            !(await tx.condicoesRepasseMensalidade.findFirst({
              where: { clinicaId: ator.clinicaId, cobrancaId: d.cobrancaId, versao: d.depois },
              select: { id: true },
            }))
          )
            throw new AcessoNegado();
          const linhas = await tx.condicoesRepasseMensalidade.findMany({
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
