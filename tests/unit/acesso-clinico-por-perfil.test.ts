import { describe, expect, it } from "vitest";
import { definirEscopo, type SujeitoAcesso } from "../../src/shared/auth/policies/matriz";

const clinicaId = "11111111-1111-4111-8111-111111111111";
const sujeito: SujeitoAcesso = {
  usuarioId: "22222222-2222-4222-8222-222222222222",
  clinicaId,
  ativo: true,
  clinicaAtiva: true,
  versaoCredenciais: 1,
  perfis: ["psicologo"],
  profissional: {
    id: "33333333-3333-4333-8333-333333333333",
    clinicaId,
    ativo: true,
    especialidades: ["psicologia"],
  },
};

describe("acesso clínico após cadastro por perfil", () => {
  it("permite agenda própria e exige vínculo no acesso ao paciente", () => {
    expect(definirEscopo(sujeito, "agenda", "criar")?.proprioProfissional).toBe(true);
    expect(definirEscopo(sujeito, "pacienteAdministrativo", "ler")?.vinculo).toBe(true);
  });

  it("mantém notas privadas restritas ao psicólogo autor", () => {
    const escopo = definirEscopo(sujeito, "notaPrivada", "ler");
    expect(escopo?.vinculo).toBe(true);
    expect(escopo?.autoria).toBe(true);
    expect(definirEscopo({ ...sujeito, perfis: ["recepcao"] }, "notaPrivada", "ler")).toBeNull();
  });

  it("revoga agenda clínica ao desativar o registro profissional", () => {
    expect(
      definirEscopo(
        { ...sujeito, profissional: { ...sujeito.profissional!, ativo: false } },
        "agenda",
        "criar",
      ),
    ).toBeNull();
  });
});
