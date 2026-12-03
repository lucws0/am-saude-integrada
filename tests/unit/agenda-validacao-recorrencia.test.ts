import { describe, expect, it } from "vitest";
import { regraSemanalSchema } from "../../src/modules/agenda/domain/recorrencia/semanal";

const regra = {
  primeiraData: "2027-01-05",
  horario: "14:00",
  intervaloSemanas: 1,
  quantidade: 10,
  ate: "2027-03-09",
};

describe("validação da série semanal", () => {
  it("atribui ao campo final uma data fora do ano permitido", () => {
    const resultado = regraSemanalSchema.safeParse({ ...regra, ate: "3000-01-01" });
    expect(resultado.success).toBe(false);
    if (!resultado.success) expect(resultado.error.issues[0].path).toEqual(["ate"]);
  });

  it("atribui ao campo final um término além dos 366 dias", () => {
    const resultado = regraSemanalSchema.safeParse({ ...regra, ate: "2028-01-07" });
    expect(resultado.success).toBe(false);
    if (!resultado.success) expect(resultado.error.issues[0].path).toEqual(["ate"]);
  });
});
