import { z } from "zod";
import type { Prisma, PrismaClient } from "../../../shared/database/generated/prisma/client";
import { autorizar, type Solicitante } from "../../../shared/auth/policies/servidor";
import { AcessoNegado } from "../../../shared/auth/policies/erros";
import { filtroLeituraPrisma } from "../../../shared/auth/policies/filtros";

/** Leitura administrativa da agenda, sem dados de prontuário nem link da sessão online. */
export function criarConsultaProximosAtendimentos(banco: PrismaClient) {
  return {
    async listar(ator: Solicitante, pacienteId: string) {
      z.uuid().parse(pacienteId);
      return banco.$transaction(async (tx) => {
        const pacienteEscopo = await autorizar(tx, ator, "pacienteAdministrativo", "ler");
        const paciente = await tx.paciente.findFirst({
          where: filtroLeituraPrisma(pacienteEscopo, "pacienteAdministrativo", {
            id: pacienteId,
          }) as Prisma.PacienteWhereInput,
          select: { id: true },
        });
        if (!paciente) throw new AcessoNegado();

        const agendaEscopo = await autorizar(tx, ator, "agenda", "ler");
        const agora = new Date();
        const where = filtroLeituraPrisma(agendaEscopo, "agenda", {
          pacienteId,
          inicio: { gt: agora },
          status: { in: ["agendado", "confirmado"] },
        }) as Prisma.SessaoWhereInput;
        const [clinica, sessoes] = await Promise.all([
          tx.clinica.findUniqueOrThrow({
            where: { id: ator.clinicaId },
            select: { fusoHorario: true },
          }),
          tx.sessao.findMany({
            where,
            orderBy: [{ inicio: "asc" }, { id: "asc" }],
            take: 5,
            select: {
              id: true,
              inicio: true,
              fim: true,
              status: true,
              modalidade: true,
              profissional: { select: { nome: true } },
              servico: { select: { nome: true } },
            },
          }),
        ]);
        return {
          fusoHorario: clinica.fusoHorario,
          itens: sessoes.map((sessao) => ({
            id: sessao.id,
            inicio: sessao.inicio.toISOString(),
            fim: sessao.fim.toISOString(),
            status: sessao.status,
            modalidade: sessao.modalidade,
            profissionalNome: sessao.profissional.nome,
            servicoNome: sessao.servico.nome,
          })),
        };
      });
    },
  };
}

export type ProximosAtendimentos = Awaited<
  ReturnType<ReturnType<typeof criarConsultaProximosAtendimentos>["listar"]>
>;
