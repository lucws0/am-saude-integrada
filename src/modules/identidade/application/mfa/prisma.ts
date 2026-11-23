import "server-only";
import type { Prisma, PrismaClient } from "../../../../shared/database/generated/prisma/client";
import type { BancoSqlMfa, ConexaoSqlMfa } from "./repositorio-sql";

/** A conexão SQL só pode ser resolvida enquanto a transação que a criou estiver aberta. */
export function criarBancoPrismaMfa(banco: PrismaClient) {
  const transacoes = new WeakMap<ConexaoSqlMfa, Prisma.TransactionClient>();
  const adapter: BancoSqlMfa = {
    transacao(executar) {
      return banco.$transaction(
        async (tx) => {
          const sql: ConexaoSqlMfa = {
            async query<T extends Record<string, unknown>>(texto: string, parametros: unknown[]) {
              if (!transacoes.has(sql)) throw new Error("Transação MFA encerrada");
              // Apenas SQL estático do módulo; valores sempre enviados como parâmetros.
              return { rows: await tx.$queryRawUnsafe<T[]>(texto, ...parametros) };
            },
          };
          transacoes.set(sql, tx);
          try {
            return await executar(sql);
          } finally {
            transacoes.delete(sql);
          }
        },
        { isolationLevel: "ReadCommitted", maxWait: 5000, timeout: 10000 },
      );
    },
  };
  return {
    banco: adapter,
    transacaoPrisma(sql: ConexaoSqlMfa) {
      const tx = transacoes.get(sql);
      if (!tx) throw new Error("Transação MFA inexistente ou encerrada");
      return tx;
    },
  };
}
