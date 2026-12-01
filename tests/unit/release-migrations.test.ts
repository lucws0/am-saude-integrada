import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";

const raiz = path.resolve(import.meta.dirname, "../../prisma/migrations");

async function migrations() {
  const entradas = await readdir(raiz, { withFileTypes: true });
  return entradas
    .filter((e) => e.isDirectory() && /^\d{14}_[a-z0-9_]+$/.test(e.name))
    .map((e) => e.name)
    .sort();
}

/** Remover comentários: eles descrevem intervenções proibidas sem executá-las. */
function sqlEfetivo(sql: string) {
  return sql.replace(/--[^\n]*/g, "").toUpperCase();
}

describe("prontidão de release — migrations versionadas (T-7.8)", () => {
  it("toda migration é versionada e não executa destruição de esquema", async () => {
    const versoes = await migrations();
    expect(versoes.length).toBeGreaterThan(0);
    const vistas = new Set<string>();
    for (const versao of versoes) {
      const sql = sqlEfetivo(await readFile(path.join(raiz, versao, "migration.sql"), "utf8"));
      expect(vistas.has(versao)).toBe(false);
      vistas.add(versao);
      expect(sql.trim().length).toBeGreaterThan(0);
      expect(sql).not.toMatch(/\bDROP\s+(TABLE|SCHEMA|COLUMN)\b/);
      expect(sql).not.toMatch(/(^|[;\n])\s*TRUNCATE\s+(TABLE\s+)?[A-Z"]/m);
      expect(sql).not.toMatch(
        /\bALTER\s+TABLE\s+\S+\s+DROP\s+(COLUMN|CONSTRAINT\s+\S+\s+CASCADE)\b/,
      );
      expect(sql).not.toMatch(/\bDELETE\s+FROM\b/);
    }
  });

  it("ordenação por timestamp é estritamente crescente", async () => {
    const versoes = await migrations();
    const numeros = versoes.map((v) => Number(v.slice(0, 14)));
    for (let i = 1; i < numeros.length; i++) expect(numeros[i]).toBeGreaterThan(numeros[i - 1]);
  });
});
