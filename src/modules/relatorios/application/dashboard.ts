import { z } from "zod";
import type { PrismaClient } from "../../../shared/database/generated/prisma/client";
import type { Solicitante } from "../../../shared/auth/policies/servidor";
import { dataFinanceiraNoFuso } from "../../financeiro/domain/cobrancas";
import { travarRazao } from "../../financeiro/application/recebiveis";
import { acessoDashboard, revalidarDashboard } from "./acesso";
import {
  periodoDashboardSchema,
  resumirProducao,
  resumirFinanceiro,
  percentual,
} from "../domain/dashboard";
import { consultarOperacional, consultarFinanceiro } from "../infrastructure/consultas";

export function criarDashboard(banco: PrismaClient) {
  return {
    contexto(ator: Solicitante) {
      return banco.$transaction(async (tx) => {
        await acessoDashboard(tx, ator);
        const { fusoHorario } = await tx.clinica.findUniqueOrThrow({
          where: { id: ator.clinicaId },
          select: { fusoHorario: true },
        });
        const hoje = dataFinanceiraNoFuso(new Date(), fusoHorario);
        return { usuarioId: ator.id, fusoHorario, inicio: `${hoje.slice(0, 7)}-01`, fim: hoje };
      });
    },
    consultar(ator: Solicitante, entrada: unknown) {
      return banco.$transaction(
        async (tx) => {
          const acesso = await acessoDashboard(tx, ator);
          const periodo = periodoDashboardSchema.parse(entrada);
          if (acesso.financeiro) await travarRazao(tx, ator.clinicaId);
          await revalidarDashboard(tx, ator, acesso);
          const { fusoHorario } = await tx.clinica.findUniqueOrThrow({
            where: { id: ator.clinicaId },
            select: { fusoHorario: true },
          });
          const instante = new Date();
          const operacional =
            acesso.operacional || acesso.proprio
              ? await consultarOperacional(
                  tx,
                  acesso,
                  ator.clinicaId,
                  periodo,
                  fusoHorario,
                  instante,
                )
              : null;
          const financeiro = acesso.financeiro
            ? resumirFinanceiro(
                await consultarFinanceiro(tx, acesso.financeiro, periodo, fusoHorario),
              )
            : null;
          const capacidade = operacional
            ? z
                .strictObject({
                  disponiveisSegundos: z.number().finite().nonnegative(),
                  ocupadosSegundos: z.number().finite().nonnegative(),
                })
                .parse(operacional.ocupacao)
            : null;
          await revalidarDashboard(tx, ator, acesso);
          return {
            ...periodo,
            fusoHorario,
            geradoEm: instante.toISOString(),
            escopo: {
              operacional: Boolean(acesso.operacional),
              financeiro: Boolean(acesso.financeiro),
              proprio: Boolean(acesso.proprio),
            },
            operacional:
              operacional && capacidade
                ? {
                    ...resumirProducao(operacional.profissionais),
                    pacientesAtivos: z
                      .number()
                      .int()
                      .nonnegative()
                      .parse(operacional.pacientesAtivos),
                    ocupacao: {
                      ...capacidade,
                      percentual: percentual(
                        Math.round(capacidade.ocupadosSegundos * 1000),
                        Math.round(capacidade.disponiveisSegundos * 1000),
                      ),
                    },
                  }
                : null,
            financeiro,
          };
        },
        { timeout: 20000 },
      );
    },
  };
}
export type ResultadoDashboard = Awaited<
  ReturnType<ReturnType<typeof criarDashboard>["consultar"]>
>;
