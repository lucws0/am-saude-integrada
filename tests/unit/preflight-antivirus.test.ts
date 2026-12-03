import { expect, it, vi } from "vitest";
import { validarAntivirus } from "../../src/workers/preflight-antivirus";
import type { Antivirus } from "../../src/shared/storage/antivirus";

it("exige arquivo limpo e deteccao EICAR, apagando os buffers", async () => {
  const buffers: Buffer[] = [];
  const verificar = vi.fn<Antivirus["verificar"]>(async (bytes) => {
    buffers.push(bytes);
    if (buffers.length === 1) return "limpo";
    expect(bytes.length).toBe(68);
    expect(bytes.toString()).toContain("EICAR-STANDARD-ANTIVIRUS-TEST-FILE");
    return "infectado";
  });
  await validarAntivirus({ verificar });
  expect(verificar).toHaveBeenCalledTimes(2);
  expect(buffers.every((b) => b.every((v) => v === 0))).toBe(true);
});
it("nega scanner que libera tudo", async () => {
  await expect(validarAntivirus({ verificar: async () => "limpo" })).rejects.toThrow(
    "Varredura indisponível",
  );
});
it("nega scanner que rejeita tudo", async () => {
  const verificar = vi.fn<Antivirus["verificar"]>().mockResolvedValue("infectado");
  await expect(validarAntivirus({ verificar })).rejects.toThrow();
  expect(verificar).toHaveBeenCalledTimes(1);
});
it("oculta erro externo e apaga buffer mesmo em falha", async () => {
  let recebido: Buffer | undefined;
  await expect(
    validarAntivirus({
      verificar: async (bytes) => {
        recebido = bytes;
        throw new Error("segredo");
      },
    }),
  ).rejects.toThrow("Varredura indisponível");
  expect(recebido?.every((v) => v === 0)).toBe(true);
});
