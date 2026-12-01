import { expect, it, vi } from "vitest";
import { criarEnsaioMemoria } from "../../scripts/operacao/recuperacao-completa";
import { recuperarCompleto } from "../../src/shared/operacao/recuperacao-completa";

it("executa todas as etapas da fixture cifrada sem banco ou objetos externos", async () => {
  const { manifesto, adapters } = criarEnsaioMemoria();
  const r = await recuperarCompleto(manifesto, adapters);
  expect(r.sucesso).toBe(true);
  expect(r.escopo).toBe("ensaio-sintetico");
  expect(r.etapas.map((e) => e.etapa)).toEqual([
    "manifesto",
    "banco-copia",
    "chaveiro-objetos",
    "banco-restore",
    "objetos-restore",
    "reaplicacao",
    "anonimizacao",
    "conferencia",
  ]);
});

it("falha na anonimização impede conferência e declaração de sucesso", async () => {
  const { manifesto, adapters } = criarEnsaioMemoria();
  adapters.anonimizacao.reaplicar = async () => {
    throw new Error("falha sintética");
  };
  const conferir = vi.spyOn(adapters.banco, "conferirDestino");
  const r = await recuperarCompleto(manifesto, adapters);
  expect(r.sucesso).toBe(false);
  expect(r.rtoObservadoMs).toBeNull();
  expect(r.etapas.at(-1)).toMatchObject({ etapa: "anonimizacao", sucesso: false });
  expect(conferir).not.toHaveBeenCalled();
});
