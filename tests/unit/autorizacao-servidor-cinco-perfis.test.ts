import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Prisma } from "../../src/shared/database/generated/prisma/client";
import type { CodigoPerfil } from "../../src/modules/identidade/domain/perfis";
import { AcessoNegado } from "../../src/shared/auth/policies/erros";

vi.mock("../../src/shared/audit/eventos", () => ({ registrarNegativaClinica: vi.fn() }));

import { registrarNegativaClinica } from "../../src/shared/audit/eventos";
import { autorizar } from "../../src/shared/auth/policies/servidor";

const clinicaId = "11111111-1111-4111-8111-111111111111";
const usuarioId = "22222222-2222-4222-8222-222222222222";
const profissionalId = "33333333-3333-4333-8333-333333333333";
const ator = { id: usuarioId, clinicaId };

function transacao(perfil: CodigoPerfil, ativo = true) {
  const profissional = perfil === "psicologo" || perfil === "fisioterapeuta";
  const $queryRaw = vi.fn().mockResolvedValue(
    ativo
      ? [
          {
            id: usuarioId,
            clinicaId,
            versaoCredenciais: 1,
            perfis: [perfil],
            profissionalId: profissional ? profissionalId : null,
            profissionalClinicaId: profissional ? clinicaId : null,
            profissionalAtivo: profissional,
            especialidades:
              perfil === "psicologo"
                ? ["psicologia"]
                : perfil === "fisioterapeuta"
                  ? ["fisioterapia"]
                  : [],
          },
        ]
      : [],
  );
  return { tx: { $queryRaw } as unknown as Prisma.TransactionClient, $queryRaw };
}

describe("autorização do servidor por perfil", () => {
  beforeEach(() => vi.clearAllMocks());

  it.each(["admin", "recepcao", "fisioterapeuta", "financeiro"] as const)(
    "nega nota privada ao perfil %s e registra negativa clínica",
    async (perfil) => {
      const { tx, $queryRaw } = transacao(perfil);
      await expect(autorizar(tx, ator, "notaPrivada", "ler")).rejects.toBeInstanceOf(AcessoNegado);
      expect($queryRaw).toHaveBeenCalledTimes(1);
      expect(registrarNegativaClinica).toHaveBeenCalledWith(
        expect.objectContaining({ clinicaId, atorId: usuarioId, recurso: "notaPrivada" }),
      );
    },
  );

  it("concede nota privada somente ao psicólogo com vínculo e autoria", async () => {
    const { tx } = transacao("psicologo");
    await expect(autorizar(tx, ator, "notaPrivada", "ler")).resolves.toMatchObject({
      profissionalId,
      vinculo: true,
      autoria: true,
    });
    expect(registrarNegativaClinica).not.toHaveBeenCalled();
  });

  it("não permite que o perfil financeiro leia prontuário ou que profissional leia caixa", async () => {
    await expect(
      autorizar(transacao("financeiro").tx, ator, "registroPsicologico", "ler"),
    ).rejects.toBeInstanceOf(AcessoNegado);
    await expect(
      autorizar(transacao("psicologo").tx, ator, "financeiro", "ler"),
    ).rejects.toBeInstanceOf(AcessoNegado);
    await expect(
      autorizar(transacao("financeiro").tx, ator, "financeiro", "ler"),
    ).resolves.toMatchObject({
      recurso: "financeiro",
    });
  });

  it("reserva a exportação de documento clínico ao profissional da especialidade", async () => {
    for (const perfil of ["admin", "recepcao", "financeiro", "fisioterapeuta"] as const)
      await expect(
        autorizar(transacao(perfil).tx, ator, "registroPsicologico", "exportar"),
      ).rejects.toBeInstanceOf(AcessoNegado);
    await expect(
      autorizar(transacao("psicologo").tx, ator, "registroPsicologico", "exportar"),
    ).resolves.toMatchObject({ autoria: true, vinculo: true });
  });

  it("nega acesso clínico quando a conta deixa de constar na consulta ativa", async () => {
    await expect(
      autorizar(transacao("psicologo", false).tx, ator, "notaPrivada", "ler"),
    ).rejects.toBeInstanceOf(AcessoNegado);
    expect(registrarNegativaClinica).toHaveBeenCalledOnce();
  });
});
