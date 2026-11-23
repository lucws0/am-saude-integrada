import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import type {
  Prisma,
  PrismaClient,
  ApuracaoRateioPacote,
} from "../../../../shared/database/generated/prisma/client";
import { autorizar, type Solicitante } from "../../../../shared/auth/policies/servidor";
import { AcessoNegado } from "../../../../shared/auth/policies/erros";
import { travarRazao } from "../recebiveis";
import { AuditoriaFinanceiraIndisponivel } from "../precos";
import {
  apurarTransicaoPacote,
  transicaoApuracaoPacoteSchema,
  consultarApuracaoPacoteSchema,
  registrarApuracaoPacoteSchema,
  historicoApuracaoPacoteSchema,
  ConflitoApuracaoPacote,
} from "../../domain/repasses/apuracao-pacote";
type Tx = Prisma.TransactionClient;
type Base = {
  composicaoId: string;
  anteriorId: string | null;
  transicao: Prisma.JsonValue;
  assinaturaConferida: string;
};
const ultima = (tx: Tx, ator: Solicitante, cobrancaId: string) =>
  tx.apuracaoRateioPacote.findFirst({
    where: { clinicaId: ator.clinicaId, cobrancaId },
    orderBy: { versao: "desc" },
  });
async function preparar(tx: Tx, ator: Solicitante, acao: "ler" | "criar") {
  await autorizar(tx, ator, "financeiro", acao);
  await travarRazao(tx, ator.clinicaId);
  await autorizar(tx, ator, "financeiro", acao);
}
async function conferirCobranca(tx: Tx, ator: Solicitante, cobrancaId: string) {
  if (
    !(await tx.cobranca.findFirst({
      where: { id: cobrancaId, clinicaId: ator.clinicaId },
      select: { id: true },
    }))
  )
    throw new AcessoNegado();
}
function publica(p: ApuracaoRateioPacote) {
  return {
    id: p.id,
    cobrancaId: p.cobrancaId,
    composicaoId: p.composicaoId,
    versao: p.versao,
    anteriorId: p.anteriorId,
    transicao: transicaoApuracaoPacoteSchema.parse(p.transicao),
    criadoEm: p.criadoEm.toISOString(),
    integracaoLiquidacao: "saldo_profissional" as const,
  };
}
async function carregarBase(
  tx: Tx,
  ator: Solicitante,
  cobrancaId: string,
  anterior: ApuracaoRateioPacote | null,
) {
  const [base] = await tx.$queryRaw<
    Base[]
  >`SELECT * FROM base_apuracao_rateio_pacote(${ator.clinicaId}::uuid,${cobrancaId}::uuid)`;
  if (!base) return null;
  const atual = await tx.composicaoRateioPacote.findFirstOrThrow({
    where: { id: base.composicaoId, clinicaId: ator.clinicaId, cobrancaId },
    select: { snapshot: true },
  });
  const antiga = anterior
    ? await tx.composicaoRateioPacote.findFirstOrThrow({
        where: { id: anterior.composicaoId, clinicaId: ator.clinicaId, cobrancaId },
        select: { snapshot: true },
      })
    : null;
  const transicao = apurarTransicaoPacote({
    anterior: antiga?.snapshot ?? null,
    atual: atual.snapshot,
  });
  if (
    base.anteriorId !== (anterior?.id ?? null) ||
    !isDeepStrictEqual(transicaoApuracaoPacoteSchema.parse(base.transicao), transicao)
  )
    throw new ConflitoApuracaoPacote(
      "BASE_INCOMPATIVEL",
      "As posições do pacote exigem nova conferência.",
    );
  return { ...base, transicao };
}
export function criarGestaoApuracoesPacotes(banco: PrismaClient) {
  return {
    conferir: (ator: Solicitante, entrada: unknown) =>
      banco.$transaction(
        async (tx) => {
          await preparar(tx, ator, "ler");
          const d = consultarApuracaoPacoteSchema.parse(entrada);
          await conferirCobranca(tx, ator, d.cobrancaId);
          const anterior = await ultima(tx, ator, d.cobrancaId);
          const base = await carregarBase(tx, ator, d.cobrancaId, anterior);
          return {
            cobrancaId: d.cobrancaId,
            ultima: anterior ? publica(anterior) : null,
            composicaoId: base?.composicaoId ?? null,
            assinaturaConferencia: base?.assinaturaConferida ?? null,
            transicao: base?.transicao ?? null,
            podeRegistrar:
              !!base &&
              anterior?.composicaoId !== base.composicaoId &&
              anterior?.versao !== 2147483647,
            restricao: !base
              ? "composicao_ausente_ou_desatualizada"
              : anterior?.versao === 2147483647
                ? "limite_versao"
                : null,
            integracaoLiquidacao: "saldo_profissional" as const,
          };
        },
        { timeout: 20000 },
      ),
    registrar: (ator: Solicitante, entrada: unknown) =>
      banco.$transaction(
        async (tx) => {
          await preparar(tx, ator, "criar");
          const d = registrarApuracaoPacoteSchema.parse(entrada);
          const pedidoHash = createHash("sha256").update(JSON.stringify(d)).digest("hex");
          const existente = await tx.apuracaoRateioPacote.findUnique({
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
              throw new ConflitoApuracaoPacote(
                "PEDIDO_DIVERGENTE",
                "A solicitação já foi usada com outros dados.",
              );
            return { ...publica(existente), reutilizado: true };
          }
          await conferirCobranca(tx, ator, d.cobrancaId);
          const anterior = await ultima(tx, ator, d.cobrancaId);
          const base = await carregarBase(tx, ator, d.cobrancaId, anterior);
          if (!base)
            throw new ConflitoApuracaoPacote(
              "BASE_INCOMPATIVEL",
              "A composição aprovada deve ser atual e conferida antes de apurar.",
            );
          if (anterior?.composicaoId === base.composicaoId)
            throw new ConflitoApuracaoPacote("SEM_ALTERACAO", "Esta composição já foi apurada.");
          if (
            d.anteriorId !== (anterior?.id ?? null) ||
            d.composicaoId !== base.composicaoId ||
            d.assinaturaConferida !== base.assinaturaConferida
          )
            throw new ConflitoApuracaoPacote(
              "CONFERENCIA",
              "A composição ou posição anterior mudou. Confira novamente.",
            );
          if (anterior?.versao === 2147483647)
            throw new ConflitoApuracaoPacote(
              "LIMITE_VERSAO",
              "O histórico exige tratamento específico.",
            );
          const r = await tx.apuracaoRateioPacote.create({
            data: {
              clinicaId: ator.clinicaId,
              cobrancaId: d.cobrancaId,
              composicaoId: base.composicaoId,
              versao: (anterior?.versao ?? 0) + 1,
              anteriorId: anterior?.id ?? null,
              transicao: base.transicao,
              assinaturaConferida: base.assinaturaConferida,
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
                recurso: "apuracao_rateio_pacote",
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
          await preparar(tx, ator, "ler");
          const d = historicoApuracaoPacoteSchema.parse(entrada);
          await conferirCobranca(tx, ator, d.cobrancaId);
          if (
            d.depois &&
            !(await tx.apuracaoRateioPacote.findFirst({
              where: { clinicaId: ator.clinicaId, cobrancaId: d.cobrancaId, versao: d.depois },
              select: { id: true },
            }))
          )
            throw new AcessoNegado();
          const linhas = await tx.apuracaoRateioPacote.findMany({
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
