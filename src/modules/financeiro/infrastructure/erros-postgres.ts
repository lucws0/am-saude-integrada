/** Somente SQLSTATE; não devolve DETAIL, IDs, valores ou mensagens do driver. */
export function sqlStateFinanceiro(e: unknown): string | undefined {
  const vistos = new Set<object>();
  function visitar(v: unknown, n: number): string | undefined {
    if (!v || typeof v !== "object" || n > 8 || vistos.has(v)) return;
    vistos.add(v);
    const r = v as Record<string, unknown>;
    for (const k of ["code", "sqlState", "originalCode"])
      if (typeof r[k] === "string" && /^[0-9A-Z]{5}$/.test(r[k]) && !r[k].startsWith("P"))
        return r[k];
    for (const k of ["cause", "meta", "driverAdapterError", "originalError"]) {
      const c = visitar(r[k], n + 1);
      if (c) return c;
    }
  }
  return visitar(e, 0);
}
