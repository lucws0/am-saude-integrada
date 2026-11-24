import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";

const raiz = path.resolve(import.meta.dirname, "../../prisma/migrations");
/** Migrations até este timestamp são legado; novas não podem ampliar privilégios. */
const CORTE_PRIVILEGIOS = 20261115000000;

async function migrations() {
  const entradas = await readdir(raiz, { withFileTypes: true });
  return entradas
    .filter((e) => e.isDirectory() && /^\d{14}_[a-z0-9_]+$/.test(e.name))
    .map((e) => e.name)
    .sort();
}

/** Sem comentários: eles podem descrever ações proibidas sem executá-las. */
function sqlEfetivo(sql: string) {
  return sql.replace(/--[^\n]*/g, "").replace(/\/\*[\s\S]*?\*\//g, "");
}

function identificadores(lista: string) {
  return [...lista.matchAll(/"([A-Za-z_][\w]*)"|([A-Za-z_][\w]*)/g)].map((m) => m[1] ?? m[2]);
}

describe("prontidão de segurança — privilégios mínimos no banco (T-7.4)", () => {
  it("nenhuma migration concede privilégios a PUBLIC", async () => {
    for (const versao of await migrations()) {
      const sql = sqlEfetivo(await readFile(path.join(raiz, versao, "migration.sql"), "utf8"));
      expect(sql, versao).not.toMatch(/\bGRANT\b[\s\S]*?\bTO\s+PUBLIC\b/i);
    }
  });

  it("novas tabelas e funções revogam privilégios de PUBLIC na mesma migration", async () => {
    for (const versao of await migrations()) {
      if (Number(versao.slice(0, 14)) <= CORTE_PRIVILEGIOS) continue;
      const sql = sqlEfetivo(await readFile(path.join(raiz, versao, "migration.sql"), "utf8"));

      const tabelas = new Set(
        [...sql.matchAll(/\bCREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?([^\s(]+)/gi)].map((m) =>
          identificadores(m[1])[0]?.toLowerCase(),
        ),
      );
      const funcoes = new Set(
        [...sql.matchAll(/\bCREATE\s+(?:OR\s+REPLACE\s+)?FUNCTION\s+([^\s(]+)/gi)].map((m) =>
          identificadores(m[1])[0]?.toLowerCase(),
        ),
      );

      for (const objeto of tabelas) {
        const revogada = [
          ...sql.matchAll(/\bREVOKE\b[\s\S]*?\bON\s+([\s\S]*?)\s+FROM\s+PUBLIC\b/gi),
        ].some((m) => identificadores(m[1]).some((i) => i.toLowerCase() === objeto));
        expect(revogada, `${versao}: tabela ${objeto} sem REVOKE FROM PUBLIC`).toBe(true);
      }
      for (const objeto of funcoes) {
        const revogada = [
          ...sql.matchAll(
            /\bREVOKE\s+(?:ALL|EXECUTE)\b[\s\S]*?\bON\s+FUNCTION\s+([\s\S]*?)\s+FROM\s+PUBLIC\b/gi,
          ),
        ].some((m) => identificadores(m[1]).some((i) => i.toLowerCase() === objeto));
        expect(revogada, `${versao}: função ${objeto} sem REVOKE EXECUTE FROM PUBLIC`).toBe(true);
      }
    }
  });
});
