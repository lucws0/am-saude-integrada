import { createHash } from "node:crypto";
import type { Prisma, PrismaClient } from "../../../shared/database/generated/prisma/client";
import {
  autorizar,
  carregarSujeito,
  type Solicitante,
} from "../../../shared/auth/policies/servidor";
import { AcessoNegado } from "../../../shared/auth/policies/erros";
import { travarRazao } from "./recebiveis";
import { AuditoriaFinanceiraIndisponivel } from "./precos";
import { ConflitoCobranca } from "../domain/comandos-cobrancas";
import { ativarPoliticaFaturamentoSchema } from "../domain/politica-faturamento";
type Tx = Prisma.TransactionClient;
export async function autorizarPoliticaFaturamento(tx: Tx, ator: Solicitante) {
  await autorizar(tx, ator, "financeiro", "alterar");
  await travarRazao(tx, ator.clinicaId);
  await autorizar(tx, ator, "financeiro", "alterar");
  if (!(await carregarSujeito(tx, ator)).perfis.includes("admin")) throw new AcessoNegado();
}
async function diagnosticar(tx: Tx, ator: Solicitante) {
  const [d] = await tx.$queryRaw<
    { itens: bigint; vazias: bigint; conflito: boolean }[]
  >`SELECT (SELECT count(*) FROM itens_financeiros_sem_origem(${ator.clinicaId}::uuid)) itens,(SELECT count(*) FROM "Cobranca" c WHERE c."clinicaId"=${ator.clinicaId}::uuid AND NOT EXISTS(SELECT 1 FROM "ItemCobranca" i WHERE i."cobrancaId"=c.id)) vazias,conflito_mensal_cobertura_global(${ator.clinicaId}::uuid) conflito`;
  return {
    itensSemOrigem: Number(d.itens),
    cobrancasSemItens: Number(d.vazias),
    conflitoCoberturas: d.conflito,
    podeAtivar: d.itens === 0n && d.vazias === 0n && !d.conflito,
  };
}
export function criarConferenciaPoliticaFaturamento(banco: PrismaClient) {
  return (ator: Solicitante) =>
    banco.$transaction(
      async (tx) => {
        await autorizarPoliticaFaturamento(tx, ator);
        const p = await tx.politicaFaturamentoClinica.findUnique({
          where: { clinicaId: ator.clinicaId },
          select: { referenciaConferencia: true, criadoEm: true },
        });
        return {
          ...(await diagnosticar(tx, ator)),
          ativada: p
            ? { referenciaConferencia: p.referenciaConferencia, criadoEm: p.criadoEm.toISOString() }
            : null,
        };
      },
      { timeout: 20000 },
    );
}
export function criarAtivacaoPoliticaFaturamento(banco: PrismaClient) {
  return (ator: Solicitante, entrada: unknown) => {
    const d = ativarPoliticaFaturamentoSchema.parse(entrada),
      pedidoHash = createHash("sha256").update(JSON.stringify(d)).digest("hex");
    return banco.$transaction(
      async (tx) => {
        await autorizarPoliticaFaturamento(tx, ator);
        const p = await tx.politicaFaturamentoClinica.findUnique({
          where: { clinicaId: ator.clinicaId },
        });
        if (p) {
          if (
            p.autorizadorId !== ator.id ||
            p.chavePedido !== d.chavePedido ||
            p.pedidoHash !== pedidoHash
          )
            throw new ConflitoCobranca(
              "PEDIDO_DIVERGENTE",
              "Proteção global já ativada por outro pedido.",
            );
          return { ativada: true, reutilizado: true };
        }
        if (!(await diagnosticar(tx, ator)).podeAtivar)
          throw new ConflitoCobranca(
            "CONTEXTO",
            "Concilie todos os itens e coberturas conflitantes antes de ativar a proteção global.",
          );
        await tx.politicaFaturamentoClinica.create({
          data: { ...d, clinicaId: ator.clinicaId, autorizadorId: ator.id, pedidoHash },
        });
        try {
          await tx.eventoFinanceiro.create({
            data: {
              clinicaId: ator.clinicaId,
              atorId: ator.id,
              recurso: "politica_faturamento",
              registroId: ator.clinicaId,
              acao: "aplicar",
              correlacaoId: d.chavePedido,
            },
          });
        } catch {
          throw new AuditoriaFinanceiraIndisponivel();
        }
        return { ativada: true, reutilizado: false };
      },
      { timeout: 20000 },
    );
  };
}
