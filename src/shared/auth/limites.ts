import { createHmac } from "node:crypto";
import type { PrismaClient } from "../database/generated/prisma/client";

/** Incrementos persistidos mesmo quando uma regra já está esgotada. */
export async function consumirLimites(
  banco: PrismaClient,
  secret: string,
  regras: { chave: string; maximo: number }[],
  instante: Date,
) {
  const limites = regras
    .map((regra) => ({
      ...regra,
      hash: createHmac("sha256", secret).update(regra.chave).digest("hex"),
    }))
    .sort((a, b) => a.hash.localeCompare(b.hash));
  const corte = new Date(instante.getTime() - 15 * 60_000);
  const resultados = await banco.$transaction(async (tx) => {
    const permitidos: boolean[] = [];
    for (const limite of limites) {
      const linhas = await tx.$queryRaw<{ tentativas: number }[]>`
        INSERT INTO "LimiteAutenticacao" ("chaveHash", "inicioJanela", tentativas) VALUES (${limite.hash}, ${instante}, 1)
        ON CONFLICT ("chaveHash") DO UPDATE SET
          "inicioJanela" = CASE WHEN "LimiteAutenticacao"."inicioJanela" <= ${corte} THEN EXCLUDED."inicioJanela" ELSE "LimiteAutenticacao"."inicioJanela" END,
          tentativas = CASE WHEN "LimiteAutenticacao"."inicioJanela" <= ${corte} THEN 1 ELSE LEAST("LimiteAutenticacao".tentativas + 1, 1000000) END
        RETURNING tentativas`;
      permitidos.push(linhas[0].tentativas <= limite.maximo);
    }
    return permitidos;
  });
  return resultados.every(Boolean);
}
