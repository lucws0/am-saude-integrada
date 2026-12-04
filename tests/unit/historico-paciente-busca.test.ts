import { describe, expect, it } from "vitest";
import {
  codigosDaBuscaHistorico,
  consultaHistoricoSchema,
} from "../../src/modules/pacientes/domain/arquivos-historico";

describe("busca do histórico do paciente", () => {
  it("encontra títulos em português sem depender de acentos ou código interno", () => {
    expect(codigosDaBuscaHistorico("SÉSSÃO AGENDADA")).toContain("sessao_agendada");
    expect(codigosDaBuscaHistorico("falta registrada")).toContain("sessao_faltou");
    expect(codigosDaBuscaHistorico("termo inexistente")).toEqual([]);
  });

  it("aceita filtros com cursor completo e rejeita entradas fora do contrato", () => {
    const cursor = "11111111-1111-4111-8111-111111111111";
    expect(
      consultaHistoricoSchema.parse({
        busca: " confirmação ",
        fonte: "agenda",
        depois: cursor,
        origem: "agenda",
      }),
    ).toEqual({ busca: "confirmação", fonte: "agenda", depois: cursor, origem: "agenda" });
    expect(consultaHistoricoSchema.safeParse({ depois: cursor, fonte: "agenda" }).success).toBe(
      false,
    );
    expect(consultaHistoricoSchema.safeParse({ fonte: "notaPrivada" }).success).toBe(false);
    expect(consultaHistoricoSchema.safeParse({ busca: "a".repeat(81) }).success).toBe(false);
  });
});
