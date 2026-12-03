import { describe, expect, it } from "vitest";
import { especialidadesHabilitadas } from "../../src/modules/agenda/domain/sessoes";

describe("serviços compatíveis com o profissional", () => {
  it("mostra apenas a especialidade com habilitação e perfil correspondentes", () => {
    expect(
      especialidadesHabilitadas(
        [
          { especialidade: "psicologia", conselho: "CRP" },
          { especialidade: "fisioterapia", conselho: "CREFITO" },
        ],
        ["psicologo"],
      ),
    ).toEqual(["psicologia"]);
  });

  it("não oferece especialidade quando o perfil clínico foi removido", () => {
    expect(
      especialidadesHabilitadas(
        [{ especialidade: "fisioterapia", conselho: "CREFITO" }],
        ["recepcao"],
      ),
    ).toEqual([]);
  });
});
