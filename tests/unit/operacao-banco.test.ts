import { randomBytes, randomUUID } from "node:crypto";
import { beforeEach, expect, it, vi } from "vitest";
const f = vi.hoisted(() => ({ conectar: vi.fn(), query: vi.fn(), fechar: vi.fn() }));
// Boundary mock da conexão: nenhum PostgreSQL/pg_dump/pg_restore é iniciado.
vi.mock("pg", () => ({
  Client: class {
    connect = f.conectar;
    query = f.query;
    end = f.fechar;
  },
}));
import { comBanco, alvoVazio } from "../../scripts/operacao/banco";
import { prepararConfiguracao } from "../../scripts/operacao/seguranca";
const entrada = {
  formato: 1,
  ambiente: "ensaio",
  dados: "sinteticos",
  ambienteId: randomUUID(),
  banco: "am_ops_111111111111111111111111",
  proprietario: "am_ops_teste",
  urlEnv: "AM_OPS_TEST_URL",
};
const c = prepararConfiguracao(entrada, {
  AM_OPS_OPT_IN: `ensaio:${entrada.ambienteId}`,
  AM_OPS_OWNER_TOKEN: randomBytes(32).toString("hex"),
  AM_OPS_BACKUP_KEY: randomBytes(32).toString("base64"),
  AM_OPS_TEST_URL: `postgresql://am_ops_teste:ficticia@127.0.0.1/${entrada.banco}`,
});
beforeEach(() => {
  vi.resetAllMocks();
  f.query.mockImplementation(async (sql: string) => {
    if (sql.includes("pg_try_advisory_lock")) return { rows: [{ ok: true }] };
    if (sql.includes("current_database() nome"))
      return {
        rows: [
          {
            nome: c.config.banco,
            usuario: c.config.proprietario,
            proprietario: c.config.proprietario,
            marcador: c.marcador,
          },
        ],
      };
    if (sql.includes("rolsuper")) return { rows: [{ privilegiada: false }] };
    return { rows: [{ objetos: "0" }] };
  });
});
it("só entrega conexão após lock, propriedade e papel não privilegiado", async () => {
  const acao = vi.fn().mockResolvedValue("ok");
  expect(await comBanco(c, acao)).toBe("ok");
  expect(f.query).toHaveBeenCalledTimes(3);
  expect(acao).toHaveBeenCalledOnce();
  expect(f.fechar).toHaveBeenCalledOnce();
});
it("lock ocupado aborta e desconecta sem executar ação", async () => {
  f.query.mockResolvedValueOnce({ rows: [{ ok: false }] });
  const acao = vi.fn();
  await expect(comBanco(c, acao)).rejects.toThrow();
  expect(acao).not.toHaveBeenCalled();
  expect(f.fechar).toHaveBeenCalledOnce();
});
it("marcador de outro owner aborta antes do comando", async () => {
  f.query.mockResolvedValueOnce({ rows: [{ ok: true }] }).mockResolvedValueOnce({
    rows: [
      {
        nome: c.config.banco,
        usuario: c.config.proprietario,
        proprietario: c.config.proprietario,
        marcador: "outro",
      },
    ],
  });
  const acao = vi.fn();
  await expect(comBanco(c, acao)).rejects.toThrow();
  expect(acao).not.toHaveBeenCalled();
  expect(f.fechar).toHaveBeenCalledOnce();
});
it("papel privilegiado não pode executar restore mesmo sendo proprietário", async () => {
  const padrao = f.query.getMockImplementation()!;
  f.query.mockImplementation(async (sql: string) =>
    sql.includes("rolsuper") ? { rows: [{ privilegiada: true }] } : padrao(sql),
  );
  const acao = vi.fn();
  await expect(comBanco(c, acao)).rejects.toThrow();
  expect(acao).not.toHaveBeenCalled();
  expect(f.fechar).toHaveBeenCalledOnce();
});
it("checagem de vazio recusa objetos e permite zero", async () => {
  await comBanco(c, (cliente) => alvoVazio(cliente));
  f.query.mockResolvedValue({ rows: [{ objetos: "1" }] });
  await expect(
    alvoVazio({ query: f.query } as unknown as Parameters<typeof alvoVazio>[0]),
  ).rejects.toThrow();
});
it("falha da ação sempre fecha a conexão", async () => {
  await expect(
    comBanco(c, async () => {
      throw new Error("falha sintética");
    }),
  ).rejects.toThrow();
  expect(f.fechar).toHaveBeenCalledOnce();
});
