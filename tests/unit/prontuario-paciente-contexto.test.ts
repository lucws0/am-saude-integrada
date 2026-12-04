import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import type { PrismaClient } from "../../src/shared/database/generated/prisma/client";
import { AcessoNegado } from "../../src/shared/auth/policies/erros";
import { criarGestaoProntuarios } from "../../src/modules/prontuario/application/prontuarios";

const clinicaId = "11111111-1111-4111-8111-111111111111";
const usuarioId = "22222222-2222-4222-8222-222222222222";
const profissionalId = "33333333-3333-4333-8333-333333333333";
const pacienteId = "44444444-4444-4444-8444-444444444444";
const outroPacienteId = "55555555-5555-4555-8555-555555555555";
const ator = { id: usuarioId, clinicaId };

function cenario(perfis = ["psicologo"]) {
  const tx = {
    $queryRaw: vi.fn().mockResolvedValue([
      {
        id: usuarioId,
        clinicaId,
        versaoCredenciais: 1,
        perfis,
        profissionalId: perfis.includes("psicologo") ? profissionalId : null,
        profissionalClinicaId: perfis.includes("psicologo") ? clinicaId : null,
        profissionalAtivo: true,
        especialidades: perfis.includes("psicologo") ? ["psicologia"] : [],
      },
    ]),
    paciente: {
      findFirst: vi.fn(),
      findMany: vi
        .fn()
        .mockImplementation(async ({ where }) =>
          where.id === pacienteId
            ? [{ id: pacienteId, nome: "Paciente autorizado", nomeSocial: null }]
            : [],
        ),
    },
  };
  const banco = {
    $transaction: (fn: (cliente: typeof tx) => unknown) => fn(tx),
  } as unknown as PrismaClient;
  return { tx, gestao: criarGestaoProntuarios(banco) };
}

describe("paciente no contexto do prontuário", () => {
  it("restringe a busca ao identificador, clínica e vínculo assistencial", async () => {
    const { tx, gestao } = cenario();
    const resultado = await gestao.pacientes(ator, { especialidade: "psicologia", pacienteId });
    expect(resultado.pacientes).toEqual([{ id: pacienteId, nome: "Paciente autorizado" }]);
    expect(tx.paciente.findMany.mock.calls[0][0].where).toMatchObject({
      id: pacienteId,
      clinicaId,
      situacao: "ativo",
      vinculos: {
        some: {
          clinicaId,
          profissionalId,
          ativo: true,
          finalidade: "assistencia",
        },
      },
    });
    expect(tx.paciente.findFirst).not.toHaveBeenCalled();
  });

  it("não retorna outro paciente nem consulta o banco para perfil sem acesso clínico", async () => {
    const autorizado = cenario();
    expect(
      (
        await autorizado.gestao.pacientes(ator, {
          especialidade: "psicologia",
          pacienteId: outroPacienteId,
        })
      ).pacientes,
    ).toEqual([]);

    const financeiro = cenario(["financeiro"]);
    await expect(
      financeiro.gestao.pacientes(ator, { especialidade: "psicologia", pacienteId }),
    ).rejects.toBeInstanceOf(AcessoNegado);
    expect(financeiro.tx.paciente.findMany).not.toHaveBeenCalled();
  });
});
