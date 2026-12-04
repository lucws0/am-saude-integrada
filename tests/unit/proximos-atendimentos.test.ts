import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import type { PrismaClient } from "../../src/shared/database/generated/prisma/client";
import { AcessoNegado } from "../../src/shared/auth/policies/erros";
import { criarConsultaProximosAtendimentos } from "../../src/modules/pacientes/application/proximos-atendimentos";

const clinicaId = "11111111-1111-4111-8111-111111111111";
const usuarioId = "22222222-2222-4222-8222-222222222222";
const profissionalId = "33333333-3333-4333-8333-333333333333";
const pacienteId = "44444444-4444-4444-8444-444444444444";
const ator = { id: usuarioId, clinicaId };

function cenario(perfis: string[], pacienteEncontrado = true) {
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
      findFirst: vi.fn().mockResolvedValue(pacienteEncontrado ? { id: pacienteId } : null),
    },
    clinica: {
      findUniqueOrThrow: vi.fn().mockResolvedValue({ fusoHorario: "America/Maceio" }),
    },
    sessao: {
      findMany: vi.fn().mockResolvedValue([
        {
          id: "55555555-5555-4555-8555-555555555555",
          inicio: new Date("2027-01-12T17:00:00.000Z"),
          fim: new Date("2027-01-12T17:50:00.000Z"),
          status: "confirmado",
          modalidade: "presencial",
          profissional: { nome: "Profissional A" },
          servico: { nome: "Atendimento" },
          snapshot: { sigilo: "não retornar" },
          linkTeleatendimentoCifrado: { sigilo: "não retornar" },
        },
      ]),
    },
  };
  type TransacaoFalsa = typeof tx;
  const banco = {
    $transaction: (fn: (cliente: TransacaoFalsa) => unknown) => fn(tx),
  } as unknown as PrismaClient;
  return { tx, consulta: criarConsultaProximosAtendimentos(banco) };
}

describe("próximos atendimentos do paciente", () => {
  it("restringe a leitura à própria agenda, paciente vinculado e sessões futuras abertas", async () => {
    const { tx, consulta } = cenario(["psicologo"]);
    const resposta = await consulta.listar(ator, pacienteId);
    const pacienteWhere = tx.paciente.findFirst.mock.calls[0][0].where;
    const sessaoWhere = tx.sessao.findMany.mock.calls[0][0].where;

    expect(JSON.stringify(pacienteWhere)).toContain('"vinculos"');
    expect(JSON.stringify(pacienteWhere)).toContain(pacienteId);
    expect(JSON.stringify(pacienteWhere)).toContain(clinicaId);
    expect(JSON.stringify(sessaoWhere)).toContain(`"profissionalId":"${profissionalId}"`);
    expect(JSON.stringify(sessaoWhere)).toContain(`"pacienteId":"${pacienteId}"`);
    expect(JSON.stringify(sessaoWhere)).toContain(clinicaId);
    expect(JSON.stringify(sessaoWhere)).toContain('"status":{"in":["agendado","confirmado"]}');
    expect(JSON.stringify(sessaoWhere)).toContain('"inicio":{"gt":');
    expect(tx.sessao.findMany.mock.calls[0][0]).toMatchObject({
      take: 5,
      orderBy: [{ inicio: "asc" }, { id: "asc" }],
    });
    expect(resposta).toEqual({
      fusoHorario: "America/Maceio",
      itens: [
        {
          id: "55555555-5555-4555-8555-555555555555",
          inicio: "2027-01-12T17:00:00.000Z",
          fim: "2027-01-12T17:50:00.000Z",
          status: "confirmado",
          modalidade: "presencial",
          profissionalNome: "Profissional A",
          servicoNome: "Atendimento",
        },
      ],
    });
  });

  it("não consulta sessões se o paciente sair do escopo", async () => {
    const { tx, consulta } = cenario(["psicologo"], false);
    await expect(consulta.listar(ator, pacienteId)).rejects.toBeInstanceOf(AcessoNegado);
    expect(tx.sessao.findMany).not.toHaveBeenCalled();
  });

  it("não consulta paciente nem agenda para perfil financeiro isolado", async () => {
    const { tx, consulta } = cenario(["financeiro"]);
    await expect(consulta.listar(ator, pacienteId)).rejects.toBeInstanceOf(AcessoNegado);
    expect(tx.paciente.findFirst).not.toHaveBeenCalled();
    expect(tx.sessao.findMany).not.toHaveBeenCalled();
  });
});
