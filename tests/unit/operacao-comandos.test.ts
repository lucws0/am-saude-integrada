import { mkdtemp, writeFile, readFile, rm, chmod, symlink, stat } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { randomBytes, randomUUID } from "node:crypto";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
const f = vi.hoisted(() => ({ banco: vi.fn(), dump: vi.fn(), vazio: vi.fn(), restaurar: vi.fn() }));
// Boundary mocks: pg_dump, pg_restore e SQL NÃO são executados nestes testes.
vi.mock("../../scripts/operacao/banco", () => ({
  comBanco: f.banco,
  obterDump: f.dump,
  alvoVazio: f.vazio,
  restaurarDump: f.restaurar,
}));
import { backup } from "../../scripts/operacao/backup";
import { ensaiar } from "../../scripts/operacao/ensaio";
import { restore } from "../../scripts/operacao/restore";
import {
  cifrarDump,
  prepararConfiguracao,
  lerConfiguracao,
} from "../../scripts/operacao/seguranca";
let dir: string, origem: string, destino: string;
const ambienteId = randomUUID(),
  chave = randomBytes(32).toString("base64"),
  token = randomBytes(32).toString("hex");
const config = (banco: string) => ({
  formato: 1,
  ambiente: "ensaio",
  dados: "sinteticos",
  ambienteId,
  banco,
  proprietario: "am_ops_teste",
  urlEnv: "AM_OPS_TEST_URL",
});
const nomeOrigem = "am_ops_111111111111111111111111",
  nomeDestino = "am_ops_222222222222222222222222";
beforeEach(async () => {
  vi.resetAllMocks();
  dir = await mkdtemp(join(tmpdir(), "am-ops-comandos-"));
  origem = join(dir, "origem.json");
  destino = join(dir, "destino.json");
  await writeFile(origem, JSON.stringify(config(nomeOrigem)), { mode: 0o600 });
  await writeFile(destino, JSON.stringify(config(nomeDestino)), { mode: 0o600 });
  vi.stubEnv("AM_OPS_OPT_IN", `ensaio:${ambienteId}`);
  vi.stubEnv("AM_OPS_BACKUP_KEY", chave);
  vi.stubEnv("AM_OPS_OWNER_TOKEN", token);
  vi.stubEnv("AM_OPS_TEST_URL", `postgresql://am_ops_teste:ficticia@127.0.0.1/${nomeOrigem}`);
  f.banco.mockImplementation(async (_c: unknown, acao: (cliente: unknown) => unknown) => acao({}));
  f.dump.mockResolvedValue(Buffer.from("PGDMPsomente-dados-ficticios"));
  f.vazio.mockResolvedValue(undefined);
  f.restaurar.mockResolvedValue(undefined);
});
afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(dir, { recursive: true, force: true });
});
it("backup grava somente cifra privada e nunca substitui arquivo existente", async () => {
  const arquivo = join(dir, "copia.amops");
  await backup(origem, arquivo);
  const bytes = await readFile(arquivo);
  expect(bytes.includes(Buffer.from("somente-dados-ficticios"))).toBe(false);
  expect((await stat(arquivo)).mode & 0o777).toBe(0o600);
  await expect(backup(origem, arquivo)).rejects.toThrow();
  expect(await readFile(arquivo)).toEqual(bytes);
});
it("recusa diretório público antes de chamar banco", async () => {
  await chmod(dir, 0o755);
  await expect(backup(origem, join(dir, "copia.amops"))).rejects.toThrow();
  expect(f.banco).not.toHaveBeenCalled();
});
it("configuração symlink é recusada sem conectar", async () => {
  const link = join(dir, "link.json");
  await symlink(origem, link);
  await expect(lerConfiguracao(link)).rejects.toThrow();
  expect(f.banco).not.toHaveBeenCalled();
});
it("restore autentica arquivo inteiro antes do banco e não toca alvo se adulterado", async () => {
  const c = prepararConfiguracao(config(nomeOrigem), process.env),
    cifra = cifrarDump(Buffer.from("PGDMPficticio"), c);
  cifra[cifra.length - 1] ^= 1;
  const arquivo = join(dir, "copia.amops");
  await writeFile(arquivo, cifra, { mode: 0o600 });
  vi.stubEnv("AM_OPS_TEST_URL", `postgresql://am_ops_teste:ficticia@127.0.0.1/${nomeDestino}`);
  await expect(restore(destino, arquivo)).rejects.toThrow();
  expect(f.banco).not.toHaveBeenCalled();
  expect(f.restaurar).not.toHaveBeenCalled();
});
it("restore recusa alvo ocupado sem chamar pg_restore", async () => {
  const arquivo = join(dir, "copia.amops");
  await backup(origem, arquivo);
  vi.stubEnv("AM_OPS_TEST_URL", `postgresql://am_ops_teste:ficticia@127.0.0.1/${nomeDestino}`);
  f.vazio.mockRejectedValue(new Error("ocupado"));
  await expect(restore(destino, arquivo)).rejects.toThrow();
  expect(f.restaurar).not.toHaveBeenCalled();
});
it("restore válido entrega dump autenticado somente depois da checagem de vazio", async () => {
  const arquivo = join(dir, "copia.amops");
  await backup(origem, arquivo);
  vi.stubEnv("AM_OPS_TEST_URL", `postgresql://am_ops_teste:ficticia@127.0.0.1/${nomeDestino}`);
  f.restaurar.mockImplementation(async () => {
    expect(f.vazio).toHaveBeenCalledOnce();
  });
  await restore(destino, arquivo);
  expect(f.restaurar).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ config: expect.objectContaining({ banco: nomeDestino }) }),
    Buffer.from("PGDMPsomente-dados-ficticios"),
  );
});

it("ensaio exige bancos distintos antes de qualquer acesso", async () => {
  await expect(ensaiar(origem, origem, join(dir, "copia.amops"))).rejects.toThrow();
  expect(f.banco).not.toHaveBeenCalled();
});
it("ensaio não faz backup se linhas sintéticas não conferem", async () => {
  await writeFile(
    destino,
    JSON.stringify({ ...config(nomeDestino), urlEnv: "AM_OPS_DESTINO_URL" }),
    { mode: 0o600 },
  );
  vi.stubEnv("AM_OPS_DESTINO_URL", `postgresql://am_ops_teste:ficticia@127.0.0.1/${nomeDestino}`);
  f.banco.mockImplementation(async (_c: unknown, acao: (cliente: unknown) => unknown) =>
    acao({ query: async () => ({ rows: [{ id: 1, marcador: "invalido" }] }) }),
  );
  await expect(ensaiar(origem, destino, join(dir, "copia.amops"))).rejects.toThrow();
  expect(f.dump).not.toHaveBeenCalled();
  expect(f.restaurar).not.toHaveBeenCalled();
});
