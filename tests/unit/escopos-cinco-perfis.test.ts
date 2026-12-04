import { describe, expect, it } from "vitest";
import { definirEscopo, type SujeitoAcesso } from "../../src/shared/auth/policies/matriz";
import type { CodigoPerfil } from "../../src/modules/identidade/domain/perfis";

const clinicaId = "11111111-1111-4111-8111-111111111111";
const profissionalId = "33333333-3333-4333-8333-333333333333";

function sujeito(perfil: CodigoPerfil): SujeitoAcesso {
  const especialidades =
    perfil === "psicologo"
      ? (["psicologia"] as const)
      : perfil === "fisioterapeuta"
        ? (["fisioterapia"] as const)
        : [];
  return {
    usuarioId: "22222222-2222-4222-8222-222222222222",
    clinicaId,
    ativo: true,
    clinicaAtiva: true,
    versaoCredenciais: 1,
    perfis: [perfil],
    profissional: especialidades.length
      ? { id: profissionalId, clinicaId, ativo: true, especialidades }
      : null,
  };
}

describe("escopos dos cinco perfis na refatoração visual", () => {
  it.each(["admin", "recepcao", "psicologo", "fisioterapeuta", "financeiro"] as const)(
    "%s nunca recebe leitura de nota privada sem autoria psicológica",
    (perfil) => {
      const escopo = definirEscopo(sujeito(perfil), "notaPrivada", "ler");
      if (perfil === "psicologo") {
        expect(escopo).toMatchObject({ autoria: true, vinculo: true });
        expect(escopo?.profissionalId).toBe(profissionalId);
      } else expect(escopo).toBeNull();
    },
  );

  it("limita prontuário fisioterapêutico ao profissional habilitado", () => {
    for (const perfil of ["admin", "recepcao", "psicologo", "financeiro"] as const)
      expect(definirEscopo(sujeito(perfil), "fisioterapia", "ler")).toBeNull();
    expect(definirEscopo(sujeito("fisioterapeuta"), "fisioterapia", "ler")).toMatchObject({
      vinculo: true,
      profissionalId,
    });
  });

  it("separa acesso administrativo, recebimentos e financeiro", () => {
    for (const perfil of ["psicologo", "fisioterapeuta", "recepcao"] as const)
      expect(definirEscopo(sujeito(perfil), "financeiro", "ler")).toBeNull();
    for (const perfil of ["admin", "financeiro"] as const)
      expect(definirEscopo(sujeito(perfil), "financeiro", "ler")).not.toBeNull();
    expect(definirEscopo(sujeito("recepcao"), "recebimento", "criar")).not.toBeNull();
    expect(definirEscopo(sujeito("financeiro"), "pacienteAdministrativo", "ler")).toBeNull();
    expect(definirEscopo(sujeito("financeiro"), "pacienteCobranca", "ler")).not.toBeNull();
  });

  it("restringe a agenda própria e o relatório próprio por profissional", () => {
    for (const perfil of ["psicologo", "fisioterapeuta"] as const) {
      expect(definirEscopo(sujeito(perfil), "agenda", "criar")?.proprioProfissional).toBe(true);
      expect(
        definirEscopo(sujeito(perfil), "relatorioProprio", "exportar")?.proprioProfissional,
      ).toBe(true);
    }
    expect(definirEscopo(sujeito("financeiro"), "agenda", "criar")).toBeNull();
    expect(definirEscopo(sujeito("financeiro"), "relatorioProprio", "exportar")).toBeNull();
  });
});
