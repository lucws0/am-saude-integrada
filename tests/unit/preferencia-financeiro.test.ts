import { afterEach, expect, it, vi } from "vitest";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

it("mantém snapshot de servidor estável e notifica alterações da preferência", async () => {
  const alvo = new EventTarget();
  const valores = new Map<string, string>();
  vi.stubGlobal("window", alvo);
  vi.stubGlobal("sessionStorage", {
    getItem: (chave: string) => valores.get(chave) ?? null,
    setItem: (chave: string, valor: string) => valores.set(chave, valor),
  });
  const p = await import("../../src/shared/ui/app-shell/preferencia-financeiro");
  const notificar = vi.fn();
  const remover = p.assinarPreferenciaFinanceiro(notificar);
  expect(p.preferenciaFinanceiroServidor()).toBeNull();
  expect(p.lerPreferenciaFinanceiro()).toBeNull();
  p.salvarPreferenciaFinanceiro(true);
  expect(p.lerPreferenciaFinanceiro()).toBe(true);
  expect(notificar).toHaveBeenCalledTimes(1);
  valores.set("am-shell-financeiro", "false");
  alvo.dispatchEvent(new Event("storage"));
  expect(p.lerPreferenciaFinanceiro()).toBe(false);
  remover();
  p.salvarPreferenciaFinanceiro(true);
  expect(notificar).toHaveBeenCalledTimes(2);
});

it("preserva a escolha mesmo se armazenamento negar escrita com valor antigo", async () => {
  vi.stubGlobal("window", new EventTarget());
  vi.stubGlobal("sessionStorage", {
    getItem: () => "true",
    setItem: () => {
      throw new Error("armazenamento bloqueado");
    },
  });
  const p = await import("../../src/shared/ui/app-shell/preferencia-financeiro");
  expect(p.lerPreferenciaFinanceiro()).toBe(true);
  p.salvarPreferenciaFinanceiro(false);
  expect(p.lerPreferenciaFinanceiro()).toBe(false);
  expect(p.preferenciaFinanceiroServidor()).toBeNull();
});
