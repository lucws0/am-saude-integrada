import { AcessoNegado } from "../../../../shared/auth/policies/erros";
import { createHash } from "node:crypto";
import type {
  ApuracaoRepasse,
  Prisma,
  PrismaClient,
} from "../../../../shared/database/generated/prisma/client";
import { autorizar, type Solicitante } from "../../../../shared/auth/policies/servidor";
import { travarRazao } from "../recebiveis";
import { AuditoriaFinanceiraIndisponivel } from "../precos";
import { consultarBaseRepasseNaTransacao } from "./bases";
import {
  conferirApuracaoRepasseSchema,
  registrarApuracaoRepasseSchema,
  ConflitoApuracaoRepasse,
  historicoApuracoesRepasseSchema,
} from "../../domain/repasses/apuracoes";
type Tx = Prisma.TransactionClient;
type BasePersistivel = Omit<
  ApuracaoRepasse,
  | "id"
  | "autorId"
  | "chavePedido"
  | "pedidoHash"
  | "criadoEm"
  | "versao"
  | "anteriorId"
  | "movimentoCentavos"
>;
const hash = (pedido: unknown) => createHash("sha256").update(JSON.stringify(pedido)).digest("hex");
function publica(r: ApuracaoRepasse) {
  return {
    id: r.id,
    cobrancaId: r.cobrancaId,
    itemCobrancaId: r.itemCobrancaId,
    profissionalId: r.profissionalId,
    versao: r.versao,
    anteriorId: r.anteriorId,
    baseElegivelCentavos: r.baseElegivelCentavos,
    comissaoTotalCentavos: r.comissaoTotalCentavos,
    recebidoCentavos: r.recebidoCentavos,
    direitoCentavos: r.direitoCentavos,
    movimentoCentavos: r.movimentoCentavos,
    criadoEm: r.criadoEm.toISOString(),
  };
}
async function baseSql(tx: Tx, ator: Solicitante, cobrancaId: string) {
  const [b] = await tx.$queryRaw<
    BasePersistivel[]
  >`SELECT * FROM base_apuracao_repasse(${ator.clinicaId}::uuid,${cobrancaId}::uuid)`;
  return b ?? null;
}
const ultima = (tx: Tx, ator: Solicitante, cobrancaId: string) =>
  tx.apuracaoRepasse.findFirst({
    where: { clinicaId: ator.clinicaId, cobrancaId },
    orderBy: { versao: "desc" },
  });
async function preparar(tx: Tx, ator: Solicitante, acao: "ler" | "criar") {
  await autorizar(tx, ator, "financeiro", acao);
  await travarRazao(tx, ator.clinicaId);
  await autorizar(tx, ator, "financeiro", acao);
}
export function criarGestaoApuracoesRepasse(banco: PrismaClient) {
  return {
    conferir: (ator: Solicitante, entrada: unknown) =>
      banco.$transaction(
        async (tx) => {
          await autorizar(tx, ator, "financeiro", "ler");
          const { cobrancaId } = conferirApuracaoRepasseSchema.parse(entrada);
          const base = await consultarBaseRepasseNaTransacao(tx, ator, { cobrancaId });
          const anterior = await ultima(tx, ator, cobrancaId);
          const dados = base.apuracao ? await baseSql(tx, ator, cobrancaId) : null;
          if (
            base.apuracao &&
            (!dados ||
              dados.direitoCentavos !== base.apuracao.direitoRecebidoCentavos ||
              dados.comissaoTotalCentavos !== base.apuracao.comissaoTotalCentavos ||
              dados.baseElegivelCentavos !== base.baseElegivelCentavos ||
              dados.profissionalId !== base.profissionalId ||
              dados.recebidoCentavos !== base.recebidoCentavos)
          )
            throw new ConflitoApuracaoRepasse(
              "BASE_INCOMPATIVEL",
              "A base exige nova conferência antes de apurar.",
            );
          return {
            base,
            ultima: anterior ? publica(anterior) : null,
            assinaturaConferencia: dados?.assinaturaConferida ?? null,
            movimentoPrevistoCentavos: dados
              ? dados.direitoCentavos - (anterior?.direitoCentavos ?? 0)
              : null,
            podeRegistrar: !!dados && dados.assinaturaConferida !== anterior?.assinaturaConferida,
          };
        },
        { timeout: 20000 },
      ),
    registrar: (ator: Solicitante, entrada: unknown) =>
      banco.$transaction(
        async (tx) => {
          await autorizar(tx, ator, "financeiro", "criar");
          const d = registrarApuracaoRepasseSchema.parse(entrada);
          await preparar(tx, ator, "criar");
          const pedidoHash = hash(d);
          const existente = await tx.apuracaoRepasse.findUnique({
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
              throw new ConflitoApuracaoRepasse(
                "PEDIDO_DIVERGENTE",
                "A solicitação já foi usada com outros dados.",
              );
            return { ...publica(existente), reutilizado: true };
          }
          const base = await consultarBaseRepasseNaTransacao(tx, ator, {
            cobrancaId: d.cobrancaId,
          });
          const dados = base.apuracao ? await baseSql(tx, ator, d.cobrancaId) : null;
          if (!dados)
            throw new ConflitoApuracaoRepasse(
              "BASE_INCOMPATIVEL",
              "A cobrança exige uma política ou conferência específica antes de apurar.",
            );
          const anterior = await ultima(tx, ator, d.cobrancaId);
          if (
            d.anteriorId !== (anterior?.id ?? null) ||
            d.assinaturaConferida !== dados.assinaturaConferida
          )
            throw new ConflitoApuracaoRepasse(
              "CONFERENCIA",
              "A posição anterior ou os recebimentos mudaram. Confira novamente.",
            );
          if (anterior?.assinaturaConferida === dados.assinaturaConferida)
            throw new ConflitoApuracaoRepasse("SEM_ALTERACAO", "Esta posição já foi apurada.");
          const r = await tx.apuracaoRepasse.create({
            data: {
              ...dados,
              versao: (anterior?.versao ?? 0) + 1,
              anteriorId: anterior?.id ?? null,
              movimentoCentavos: dados.direitoCentavos - (anterior?.direitoCentavos ?? 0),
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
                recurso: "apuracao_repasse",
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
          await autorizar(tx, ator, "financeiro", "ler");
          const d = historicoApuracoesRepasseSchema.parse(entrada);
          await preparar(tx, ator, "ler");
          if (
            !(await tx.cobranca.findFirst({
              where: { id: d.cobrancaId, clinicaId: ator.clinicaId },
              select: { id: true },
            }))
          )
            throw new AcessoNegado();
          if (
            d.depois &&
            !(await tx.apuracaoRepasse.findFirst({
              where: { clinicaId: ator.clinicaId, cobrancaId: d.cobrancaId, versao: d.depois },
              select: { id: true },
            }))
          )
            throw new AcessoNegado();
          const linhas = await tx.apuracaoRepasse.findMany({
            where: {
              clinicaId: ator.clinicaId,
              cobrancaId: d.cobrancaId,
              ...(d.depois ? { versao: { lt: d.depois } } : {}),
            },
            orderBy: { versao: "desc" },
            take: 21,
          });
          const itens = linhas.slice(0, 20).map(publica);
          return { itens, proximo: linhas.length > 20 ? itens.at(-1)!.versao : null };
        },
        { timeout: 20000 },
      ),
  };
}
