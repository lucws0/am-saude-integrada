import { describe, expect, it, vi } from "vitest";
import { avaliarSupervisao, encaminharAlerta } from "../../src/shared/operacao/supervisao-workers";
const id = "11111111-1111-4111-8111-111111111111";
const agora = new Date("2026-11-14T12:00:00Z");
const env: Record<string, string | undefined> = {
  SUPERVISAO_WORKERS_HABILITADA: "true",
  SUPERVISAO_PROCESSAMENTO_SEGUNDOS: "120",
  MENSALIDADES_WORKER_HABILITADO: "true",
  MENSALIDADES_WORKER_CLINICA_ID: id,
  MENSALIDADES_WORKER_USUARIO_ID: id,
  CONCLUSOES_WORKER_HABILITADO: "true",
  CONCLUSOES_WORKER_CLINICA_ID: id,
  CONCLUSOES_WORKER_USUARIO_ID: id,
};
const evidencia = {
  worker: "mensalidades",
  clinicaId: id,
  atorId: id,
  heartbeat: agora.toISOString(),
  falhas: 0,
  retries: 0,
  pendentes: 0,
  leasesExpirados: 0,
  ultimaSaida: 0,
};
const avaliar = (e: unknown = evidencia, ambiente = env, worker = "mensalidades") =>
  avaliarSupervisao({ worker, evidencia: e }, ambiente, agora);
describe("supervisão local fechada", () => {
  it.each(["mensalidades", "conclusoes"])("reutiliza configuração de %s", (worker) => {
    expect(avaliar({ ...evidencia, worker }, env, worker)).toEqual({
      worker,
      status: "saudavel",
      codigo: "ok",
      saida: 0,
    });
  });
  it("exige opt-in e margem explícita", () => {
    for (const campo of [
      "SUPERVISAO_WORKERS_HABILITADA",
      "SUPERVISAO_PROCESSAMENTO_SEGUNDOS",
      "MENSALIDADES_WORKER_HABILITADO",
      "MENSALIDADES_WORKER_CLINICA_ID",
      "MENSALIDADES_WORKER_USUARIO_ID",
    ]) {
      expect(avaliar(evidencia, { ...env, [campo]: "" }).saida).toBe(1);
    }
    expect(avaliar(evidencia, { ...env, MENSALIDADES_WORKER_INTERVALO_SEGUNDOS: "1" }).saida).toBe(
      1,
    );
  });
  it("distingue ausência de evidência inválida", () => {
    expect(avaliar(null).codigo).toBe("evidencia_ausente");
    expect(avaliar({ ...evidencia, segredo: "https://senha@host/dado-clinico" }).codigo).toBe(
      "evidencia_invalida",
    );
    expect(avaliar({ ...evidencia, clinicaId: "22222222-2222-4222-8222-222222222222" }).saida).toBe(
      1,
    );
    expect(avaliar({ ...evidencia, atorId: "22222222-2222-4222-8222-222222222222" }).saida).toBe(1);
    expect(avaliar({ ...evidencia, worker: "conclusoes" }).saida).toBe(1);
  });
  it("limiar de dois ciclos mais processamento e relógio futuro", () => {
    expect(
      avaliar({ ...evidencia, heartbeat: new Date(+agora - 240000).toISOString() }).status,
    ).toBe("saudavel");
    expect(
      avaliar({ ...evidencia, heartbeat: new Date(+agora - 240001).toISOString() }).codigo,
    ).toBe("heartbeat_atrasado");
    expect(avaliar({ ...evidencia, heartbeat: new Date(+agora + 1).toISOString() }).saida).toBe(1);
  });
  it.each(["falhas", "retries", "pendentes", "leasesExpirados", "ultimaSaida"])(
    "sinaliza %s sem confundir com sucesso",
    (campo) => {
      expect(avaliar({ ...evidencia, [campo]: 1 }).codigo).toBe("falhas_ou_retries");
      expect(avaliar({ ...evidencia, [campo]: -1 }).saida).toBe(1);
    },
  );
  it("anexos sem configuração continuam fechados", () => {
    expect(avaliar(null, env, "anexos").codigo).toBe("configuracao_invalida");
  });
  it("relatório não contém entradas nem erros e envio requer adapter", async () => {
    const r = avaliar({ ...evidencia, heartbeat: "https://senha@host/dado-clinico" });
    expect(JSON.stringify(r)).not.toMatch(/senha|host|clinico|11111111/);
    const enviar = vi.fn().mockRejectedValue(new Error("segredo"));
    expect(await encaminharAlerta(r, { enviar })).toBe(false);
    expect(enviar).toHaveBeenCalledWith(r);
    enviar.mockClear();
    expect(await encaminharAlerta(avaliar(), { enviar })).toBe(true);
    expect(enviar).not.toHaveBeenCalled();
    expect(await encaminharAlerta({ ...r, segredo: "sigilo" } as typeof r, { enviar })).toBe(false);
    expect(enviar).not.toHaveBeenCalled();
  });
});
