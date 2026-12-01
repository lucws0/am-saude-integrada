import { afterEach, beforeEach, expect, it, vi } from "vitest";
const f = vi.hoisted(() => ({
  auth: vi.fn(),
  sujeito: vi.fn(),
  banco: vi.fn(),
  tx: vi.fn(),
  query: vi.fn(),
}));
// Boundary mocks: não comprovam conectividade real nem autorização persistida.
vi.mock("server-only", () => ({}));
vi.mock("../../src/shared/auth/http", () => ({ autenticarRequest: f.auth }));
vi.mock("../../src/shared/auth/servico", () => ({ SessaoInvalida: class extends Error {} }));
vi.mock("../../src/shared/auth/policies/servidor", () => ({ carregarSujeito: f.sujeito }));
vi.mock("../../src/shared/database/client", () => ({ obterBanco: f.banco }));
import { readinessGET } from "../../src/modules/privacidade/infrastructure/readiness-http";
import { SessaoInvalida } from "../../src/shared/auth/servico";
const req = () => new Request("https://clinica.example/api/readiness");
beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("AM_READINESS_ENABLED", "true");
  f.auth.mockResolvedValue({ id: "ator", clinicaId: "clinica" });
  f.sujeito.mockResolvedValue({ perfis: ["admin"] });
  f.banco.mockReturnValue({ $transaction: f.tx });
  f.tx.mockImplementation(async (cb) => cb({ $queryRaw: f.query }));
  f.query.mockResolvedValue([{ ok: 1 }]);
});
it("somente admin com opt-in obtém resposta mínima privada", async () => {
  const r = await readinessGET(req());
  expect(r.status).toBe(200);
  expect(await r.json()).toEqual({ status: "ready" });
  expect(r.headers.get("cache-control")).toBe("private, no-store");
  expect(r.headers.get("referrer-policy")).toBe("no-referrer");
  expect(f.tx).toHaveBeenCalledWith(expect.any(Function), { maxWait: 1000, timeout: 3000 });
});
it("sem sessão interrompe antes de abrir probe", async () => {
  f.auth.mockRejectedValue(new SessaoInvalida());
  const r = await readinessGET(req());
  expect(r.status).toBe(401);
  expect(f.banco).not.toHaveBeenCalled();
  expect(await r.json()).toEqual({ status: "unavailable" });
});
it.each(["financeiro", "recepcao", "psicologo"])(
  "perfil %s não consulta banco de prontidão",
  async (perfil) => {
    f.sujeito.mockResolvedValue({ perfis: [perfil] });
    const r = await readinessGET(req());
    expect(r.status).toBe(403);
    expect(f.query).not.toHaveBeenCalled();
  },
);
it("opt-in desabilitado não envia probe", async () => {
  vi.stubEnv("AM_READINESS_ENABLED", "false");
  const r = await readinessGET(req());
  expect(r.status).toBe(503);
  expect(f.query).not.toHaveBeenCalled();
});
it("falhas não revelam URL, SQL ou credenciais", async () => {
  f.query.mockRejectedValue(new Error("postgres://segredo + SQL"));
  const r = await readinessGET(req());
  expect(r.status).toBe(503);
  expect(await r.json()).toEqual({ status: "unavailable" });
  expect(r.headers.get("cache-control")).toBe("private, no-store");
});

afterEach(() => vi.unstubAllEnvs());
