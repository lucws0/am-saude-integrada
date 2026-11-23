import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "./generated/prisma/client";

/** Infraestrutura interna: recebe URL explícita; nunca usa defaults do driver. */
export function criarBanco(url: string) {
  if (!url || !["postgresql:", "postgres:"].includes(new URL(url).protocol)) {
    throw new Error("DATABASE_URL PostgreSQL explícita é obrigatória");
  }
  // O adapter Prisma serializa timestamps como UTC sem offset e pressupõe retorno UTC.
  // Fixar por conexão evita deslocamento quando o PostgreSQL herda outro fuso do host.
  const conexao = new URL(url);
  conexao.searchParams.set(
    "options",
    `${conexao.searchParams.get("options") ?? ""} -c timezone=UTC`.trim(),
  );
  return new PrismaClient({
    adapter: new PrismaPg({
      connectionString: conexao.href,
      max: 5,
      connectionTimeoutMillis: 5000,
    }),
  });
}
