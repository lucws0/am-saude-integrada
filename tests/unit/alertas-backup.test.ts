import { describe, expect, it } from "vitest";
import {
  avaliarAlertaBackup,
  encaminharAlertaBackup,
} from "../../src/shared/operacao/alertas-backup";

const agora = new Date("2026-11-21T12:00:00.000Z");
const env = {
  AM_ALERTAS_BACKUP_HABILITADAS: "true",
  AM_BACKUP_INTERVALO_MAXIMO_SEGUNDOS: "3600",
};
const evidencia = (over: Record<string, unknown> = {}) => ({
  worker: "backup",
  evidencia: {
    evento: "backup",
    ambiente: "ensaio",
    sucesso: true,
    concluidoEm: "2026-11-21T11:30:00.000Z",
    bytes: 1024,
    ...over,
  },
});

describe("alerta de backup (T-7.7)", () => {
  it("sem opt-in falha fechada, sem revelar configuração", () => {
    expect(avaliarAlertaBackup(evidencia(), {}, agora)).toEqual({
      worker: "backup",
      status: "ausente",
      codigo: "configuracao_invalida",
      saida: 1,
    });
  });

  it("evidência ausente e campos extras são recusados", () => {
    expect(avaliarAlertaBackup({ worker: "backup", evidencia: null }, env, agora).codigo).toBe(
      "evidencia_ausente",
    );
    expect(
      avaliarAlertaBackup(
        { worker: "backup", evidencia: { ...evidencia().evidencia, secreto: "x" } },
        env,
        agora,
      ).codigo,
    ).toBe("evidencia_invalida");
  });

  it("falha de backup gera alerta sem dados da cópia", () => {
    const r = avaliarAlertaBackup(evidencia({ sucesso: false }), env, agora);
    expect(r).toEqual({
      worker: "backup",
      status: "atrasado",
      codigo: "falha_backup",
      saida: 2,
    });
    expect(JSON.stringify(r)).not.toContain("bytes");
  });

  it("cópia antiga além do limite gera alerta de atraso", () => {
    const r = avaliarAlertaBackup(
      evidencia({ concluidoEm: "2026-11-21T09:00:00.000Z" }),
      env,
      agora,
    );
    expect(r.codigo).toBe("backup_atrasado");
    expect(r.saida).toBe(2);
  });

  it("heartbeat no futuro é recusado e nunca vira sucesso", () => {
    expect(
      avaliarAlertaBackup(evidencia({ concluidoEm: "2026-11-21T13:00:00.000Z" }), env, agora)
        .codigo,
    ).toBe("evidencia_invalida");
  });

  it("cópia recente e bem-sucedida é saudável", () => {
    expect(avaliarAlertaBackup(evidencia(), env, agora)).toEqual({
      worker: "backup",
      status: "saudavel",
      codigo: "ok",
      saida: 0,
    });
  });

  it("arquivo vazio nunca é saudável mesmo com sucesso declarado", () => {
    expect(avaliarAlertaBackup(evidencia({ bytes: 0 }), env, agora)).toMatchObject({
      status: "ausente",
      codigo: "evidencia_invalida",
      saida: 1,
    });
    expect(avaliarAlertaBackup(evidencia({ bytes: 0, sucesso: false }), env, agora).codigo).toBe(
      "falha_backup",
    );
  });

  it("relatório de terceiro é recusado sem confiar em worker externo", () => {
    expect(avaliarAlertaBackup({ worker: " mensalidades", evidencia: {} }, env, agora).codigo).toBe(
      "configuracao_invalida",
    );
  });

  it("encaminha somente alertas de falha, com cópia validada", async () => {
    const enviados: unknown[] = [];
    const adapter = { enviar: async (r: unknown) => void enviados.push(r) };
    const ok = avaliarAlertaBackup(evidencia(), env, agora);
    expect(await encaminharAlertaBackup(ok, adapter)).toBe(true);
    expect(enviados).toEqual([]);
    const falha = avaliarAlertaBackup(evidencia({ sucesso: false }), env, agora);
    expect(await encaminharAlertaBackup(falha, adapter)).toBe(true);
    expect(enviados).toHaveLength(1);
    expect(enviados[0]).toEqual(falha);
  });

  it("adapter com falha não é confundido com sucesso", async () => {
    const falha = avaliarAlertaBackup(evidencia({ sucesso: false }), env, agora);
    expect(
      await encaminharAlertaBackup(falha, { enviar: async () => Promise.reject(new Error()) }),
    ).toBe(false);
    expect(
      await encaminharAlertaBackup({ ...falha, saida: 9 } as never, {
        enviar: async () => {},
      }),
    ).toBe(false);
  });
});
