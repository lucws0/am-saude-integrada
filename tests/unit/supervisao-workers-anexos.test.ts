import { mkdtemp, chmod, readFile, readdir, rm, stat, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { expect, it, vi } from "vitest";
// O teste executa no Node; a barreira de bundle cliente permanece na aplicação.
vi.mock("server-only", () => ({}));
import {
  criarAdapterEvidenciaAnexos,
  criarGravadorEvidenciaAnexos,
} from "../../src/shared/operacao/supervisao-workers/anexos";
import { avaliarSupervisao } from "../../src/shared/operacao/supervisao-workers";
import { executarCicloAnexos, configuracaoWorkerAnexos } from "../../src/workers/anexos";
import { prepararEvidenciaWorkerAnexos } from "../../src/workers/anexos-supervisionados";
const id = "11111111-1111-4111-8111-111111111111";
const env: Record<string, string | undefined> = {
  SUPERVISAO_WORKERS_HABILITADA: "true",
  SUPERVISAO_PROCESSAMENTO_SEGUNDOS: "120",
  ANEXOS_WORKER_HABILITADO: "true",
  ANEXOS_WORKER_CLINICA_ID: id,
  ANEXOS_WORKER_USUARIO_ID: id,
};
const fila = { falhas: 0, retries: 0, pendentes: 0, leasesExpirados: 0 };
const resumo = () => executarCicloAnexos(configuracaoWorkerAnexos(env), async () => null);
it("ciclo ocioso autorizado + agregados produzem evidência saudável consumível", async () => {
  const coletar = vi.fn(async () => fila),
    gravar = vi.fn();
  const entrada = await criarAdapterEvidenciaAnexos(env, { coletar, gravar })(await resumo());
  expect(coletar).toHaveBeenCalledWith({ id, clinicaId: id });
  expect(gravar).toHaveBeenCalledWith(entrada);
  expect(avaliarSupervisao(entrada, env)).toEqual({
    worker: "anexos",
    status: "saudavel",
    codigo: "ok",
    saida: 0,
  });
});
it.each(["falhas", "retries", "pendentes", "leasesExpirados"])(
  "fila persistida %s impede falso saudável mesmo em ciclo ocioso",
  async (campo) => {
    const entrada = await criarAdapterEvidenciaAnexos(env, {
      coletar: async () => ({ ...fila, [campo]: 1 }),
      gravar: vi.fn(),
    })(await resumo());
    expect(avaliarSupervisao(entrada, env).status).toBe("atrasado");
  },
);
it("rejeição de ciclo e retry não desaparecem quando fila muda durante coleta", async () => {
  const processar = vi
    .fn()
    .mockResolvedValueOnce({ id, estado: "rejeitado" })
    .mockResolvedValueOnce({ id, estado: "quarentena" })
    .mockResolvedValue(null);
  const r = await executarCicloAnexos(configuracaoWorkerAnexos(env), processar);
  const entrada = await criarAdapterEvidenciaAnexos(env, {
    coletar: async () => fila,
    gravar: vi.fn(),
  })(r);
  expect(entrada.evidencia).toMatchObject({ falhas: 2, retries: 1, pendentes: 1, ultimaSaida: 2 });
});
it("não renova heartbeat e recusa escopo divergente, futuro e opt-in ausente", async () => {
  const r = await resumo();
  r.instante = new Date(Date.now() - 241000).toISOString();
  const adapter = criarAdapterEvidenciaAnexos(env, { coletar: async () => fila, gravar: vi.fn() });
  const entrada = await adapter(r);
  expect(avaliarSupervisao(entrada, env).codigo).toBe("heartbeat_atrasado");
  expect(
    avaliarSupervisao(entrada, {
      ...env,
      ANEXOS_WORKER_USUARIO_ID: "22222222-2222-4222-8222-222222222222",
    }).codigo,
  ).toBe("evidencia_invalida");
  expect(avaliarSupervisao(entrada, { ...env, ANEXOS_WORKER_HABILITADO: "false" }).saida).toBe(1);
  await expect(
    adapter({ ...r, instante: new Date(Date.now() + 1000).toISOString() }),
  ).rejects.toThrow("Evidência de anexos indisponível.");
});
it("falhas de coleta/escrita são fechadas e sanitizadas; snapshot de identidade é estável", async () => {
  const gravar = vi.fn();
  const ambiente = { ...env };
  const adapter = criarAdapterEvidenciaAnexos(ambiente, {
    coletar: async (ator) => {
      expect(ator.clinicaId).toBe(id);
      throw new Error("https://segredo@host/clinico");
    },
    gravar,
  });
  ambiente.ANEXOS_WORKER_CLINICA_ID = "invalido";
  await expect(adapter(await resumo())).rejects.toThrow(/^Evidência de anexos indisponível\.$/);
  expect(gravar).not.toHaveBeenCalled();
  const invalida = criarAdapterEvidenciaAnexos(env, {
    coletar: async () => ({ ...fila, pendentes: NaN }),
    gravar,
  });
  await expect(invalida(await resumo())).rejects.toThrow();
  expect(gravar).not.toHaveBeenCalled();
  const falhaEscrita = criarAdapterEvidenciaAnexos(env, {
    coletar: async () => fila,
    gravar: async () => {
      throw new Error("segredo");
    },
  });
  await expect(falhaEscrita(await resumo())).rejects.toThrow(
    /^Evidência de anexos indisponível\.$/,
  );
});
it("resumo inválido não vira saúde; adapter não pode mudar retorno", async () => {
  const gravar = vi.fn();
  const adapter = criarAdapterEvidenciaAnexos(env, { coletar: async () => fila, gravar });
  await expect(adapter({ ...(await resumo()), processados: 1 })).rejects.toThrow();
  expect(gravar).not.toHaveBeenCalled();
  const entrada = await criarAdapterEvidenciaAnexos(env, {
    coletar: async () => fila,
    gravar: async (e) => {
      e.evidencia.clinicaId = "invalido";
    },
  })(await resumo());
  expect(entrada.evidencia.clinicaId).toBe(id);
});
it("grava JSON privado por substituição atômica, recusa permissões e symlink", async () => {
  const pasta = await mkdtemp(path.join(tmpdir(), "am-evidencia-unit-"));
  try {
    await chmod(pasta, 0o700);
    const destino = path.join(pasta, "anexos.json");
    const gravar = criarGravadorEvidenciaAnexos(destino);
    const adapter = criarAdapterEvidenciaAnexos(env, { coletar: async () => fila, gravar });
    const entrada = await adapter(await resumo());
    expect(JSON.parse(await readFile(destino, "utf8"))).toEqual(entrada);
    expect((await stat(destino)).mode & 0o777).toBe(0o600);
    await adapter(await resumo());
    expect(await readdir(pasta)).toEqual(["anexos.json"]);
    await chmod(pasta, 0o755);
    await expect(adapter(await resumo())).rejects.toThrow();
    await chmod(pasta, 0o700);
    await chmod(destino, 0o644);
    await expect(adapter(await resumo())).rejects.toThrow();
    await rm(destino);
    await symlink("ausente", destino);
    await expect(adapter(await resumo())).rejects.toThrow();
    expect(await readdir(pasta)).toEqual(["anexos.json"]);
  } finally {
    await rm(pasta, { recursive: true, force: true });
  }
});
it("factory não ativa por ausência e exige destino absoluto no opt-in", () => {
  expect(prepararEvidenciaWorkerAnexos({})).toBeUndefined();
  expect(prepararEvidenciaWorkerAnexos({ SUPERVISAO_WORKERS_HABILITADA: "false" })).toBeUndefined();
  expect(() => prepararEvidenciaWorkerAnexos({ ...env })).toThrow();
  expect(() =>
    prepararEvidenciaWorkerAnexos({ ...env, SUPERVISAO_ANEXOS_EVIDENCIA_ARQUIVO: "relativo.json" }),
  ).toThrow();
});
