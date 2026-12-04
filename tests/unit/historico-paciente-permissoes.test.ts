import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import type { PrismaClient } from "../../src/shared/database/generated/prisma/client";
import { AcessoNegado } from "../../src/shared/auth/policies/erros";
import { criarConsultaArquivosHistorico } from "../../src/modules/pacientes/application/arquivos-historico";

const clinicaId = "11111111-1111-4111-8111-111111111111";
const usuarioId = "22222222-2222-4222-8222-222222222222";
const pacienteId = "44444444-4444-4444-8444-444444444444";

describe("filtro de origem do histórico", () => {
  it("nega origem financeira à recepção antes de consultar eventos", async () => {
    const tx = {
      $queryRaw: vi.fn().mockResolvedValue([
        {
          id: usuarioId,
          clinicaId,
          versaoCredenciais: 1,
          perfis: ["recepcao"],
          profissionalId: null,
          profissionalClinicaId: null,
          profissionalAtivo: null,
          especialidades: [],
        },
      ]),
      paciente: {
        findFirst: vi.fn().mockResolvedValue({
          id: pacienteId,
          clinica: { fusoHorario: "America/Maceio" },
        }),
      },
      sessao: { findMany: vi.fn(), groupBy: vi.fn() },
    };
    type TransacaoFalsa = typeof tx;
    const banco = {
      $transaction: (fn: (cliente: TransacaoFalsa) => unknown) => fn(tx),
    } as unknown as PrismaClient;

    await expect(
      criarConsultaArquivosHistorico(banco).historico({ id: usuarioId, clinicaId }, pacienteId, {
        fonte: "financeiro",
      }),
    ).rejects.toBeInstanceOf(AcessoNegado);
    expect(tx.sessao.groupBy).not.toHaveBeenCalled();
  });
});
