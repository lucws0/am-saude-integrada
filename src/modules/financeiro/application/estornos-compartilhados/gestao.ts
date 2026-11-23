import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { Prisma, PrismaClient } from "../../../../shared/database/generated/prisma/client";
import {
  autorizar,
  carregarSujeito,
  type Solicitante,
} from "../../../../shared/auth/policies/servidor";
import { AcessoNegado } from "../../../../shared/auth/policies/erros";
import { travarRazao } from "../recebiveis";
import { conferirFonte } from "../../infrastructure/estornos-compartilhados/fonte";
import {
  aprovarSchema,
  assinatura,
  ConflitoEstornoCompartilhado,
  pedidoSchema,
  planejar,
} from "../../domain/estornos-compartilhados/plano";

type Linha = {
  id: string;
  pagamentoId: string;
  versao: number;
  estado: string;
  fonteHash: string;
  pedidoHash: string;
  pedido: z.infer<typeof pedidoSchema>;
  plano: ReturnType<typeof planejar>;
};
async function acesso(tx: Prisma.TransactionClient, ator: Solicitante, aprovacao: boolean) {
  await autorizar(tx, ator, "financeiro", aprovacao ? "alterar" : "ler");
  const sujeito = await carregarSujeito(tx, ator);
  if (!sujeito.perfis.includes("admin") && (aprovacao || !sujeito.perfis.includes("financeiro")))
    throw new AcessoNegado();
}
async function replay(
  tx: Prisma.TransactionClient,
  ator: Solicitante,
  chave: string,
  hash: string,
) {
  const linhas = await tx.$queryRaw<
    Linha[]
  >`SELECT * FROM "PropostaEstornoCompartilhado" WHERE "clinicaId"=${ator.clinicaId}::uuid AND "autorId"=${ator.id}::uuid AND "chavePedido"=${chave}::uuid`;
  if (linhas[0] && linhas[0].pedidoHash !== hash)
    throw new ConflitoEstornoCompartilhado("Chave reutilizada com dados diferentes.");
  return linhas[0];
}
async function auditar(tx: Prisma.TransactionClient, ator: Solicitante, id: string, chave: string) {
  await tx.$executeRaw`INSERT INTO "EventoPropostaEstornoCompartilhado"("clinicaId","atorId","registroId","correlacaoId") VALUES (${ator.clinicaId}::uuid,${ator.id}::uuid,${id}::uuid,${chave}::uuid)`;
}
/** Protocolo preparatório: nenhuma operação grava EstornoPagamento nem altera recebido. */
export function criarGestaoEstornosCompartilhados(banco: PrismaClient) {
  async function executar<T>(
    ator: Solicitante,
    aprovacao: boolean,
    fn: (tx: Prisma.TransactionClient) => Promise<T>,
  ) {
    return banco.$transaction(
      async (tx) => {
        await acesso(tx, ator, aprovacao);
        await travarRazao(tx, ator.clinicaId);
        await acesso(tx, ator, aprovacao);
        return fn(tx);
      },
      { timeout: 20000 },
    );
  }
  return {
    conferir(ator: Solicitante, entrada: unknown) {
      const { pagamentoId } = z.strictObject({ pagamentoId: z.uuid() }).parse(entrada);
      return executar(ator, false, async (tx) => {
        const fonte = await conferirFonte(tx, ator, pagamentoId);
        return { fonte, fonteHash: assinatura(fonte), efeitoMonetario: false as const };
      });
    },
    solicitar(ator: Solicitante, entrada: unknown) {
      const pedido = pedidoSchema.parse(entrada),
        hash = assinatura({ comando: "solicitar", pedido });
      return executar(ator, false, async (tx) => {
        const anterior = await replay(tx, ator, pedido.chavePedido, hash);
        if (anterior) return { ...anterior, reutilizado: true };
        const fonte = await conferirFonte(tx, ator, pedido.pagamentoId),
          plano = planejar(fonte, pedido),
          id = randomUUID();
        const linhas = await tx.$queryRaw<
          Linha[]
        >`INSERT INTO "PropostaEstornoCompartilhado" (id,"clinicaId","pagamentoId","autorId","chavePedido","pedidoHash",versao,estado,"fonteHash",pedido,plano)
          VALUES (${id}::uuid,${ator.clinicaId}::uuid,${pedido.pagamentoId}::uuid,${ator.id}::uuid,${pedido.chavePedido}::uuid,${hash},1,'solicitado',${plano.fonteHash},${JSON.stringify(pedido)}::jsonb,${JSON.stringify(plano)}::jsonb) RETURNING *`;
        await auditar(tx, ator, id, pedido.chavePedido);
        return { ...linhas[0], reutilizado: false };
      });
    },
    aprovar(ator: Solicitante, entrada: unknown) {
      const d = aprovarSchema.parse(entrada),
        hash = assinatura({ comando: "aprovar", ...d });
      return executar(ator, true, async (tx) => {
        const repetido = await replay(tx, ator, d.chavePedido, hash);
        if (repetido) return { ...repetido, reutilizado: true };
        const linhas = await tx.$queryRaw<
          Linha[]
        >`SELECT * FROM "PropostaEstornoCompartilhado" WHERE id=${d.id}::uuid AND "clinicaId"=${ator.clinicaId}::uuid FOR UPDATE`;
        const original = linhas[0];
        if (!original) throw new AcessoNegado();
        if (original.versao !== d.versao || original.estado !== "solicitado")
          throw new ConflitoEstornoCompartilhado("Versão não aprovável.");
        const sucessores = await tx.$queryRaw<
          { id: string }[]
        >`SELECT id FROM "PropostaEstornoCompartilhado" WHERE "anteriorId"=${d.id}::uuid`;
        if (sucessores.length) throw new ConflitoEstornoCompartilhado("Proposta já aprovada.");
        const fonte = await conferirFonte(tx, ator, original.pagamentoId);
        const plano = planejar(fonte, original.pedido);
        if (plano.fonteHash !== original.fonteHash)
          throw new ConflitoEstornoCompartilhado("Fonte mudou. Solicite nova conferência.");
        const id = randomUUID();
        const aprovadas = await tx.$queryRaw<
          Linha[]
        >`INSERT INTO "PropostaEstornoCompartilhado" (id,"clinicaId","pagamentoId","autorId","chavePedido","pedidoHash",versao,estado,"fonteHash",pedido,plano,"anteriorId")
          VALUES (${id}::uuid,${ator.clinicaId}::uuid,${original.pagamentoId}::uuid,${ator.id}::uuid,${d.chavePedido}::uuid,${hash},2,'aprovado',${plano.fonteHash},${JSON.stringify(original.pedido)}::jsonb,${JSON.stringify(plano)}::jsonb,${original.id}::uuid) RETURNING *`;
        await auditar(tx, ator, id, d.chavePedido);
        return { ...aprovadas[0], reutilizado: false };
      });
    },
  };
}
