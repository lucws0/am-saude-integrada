import type { PrismaClient } from "../../../../shared/database/generated/prisma/client";
import type { Solicitante } from "../../../../shared/auth/policies/servidor";
import { criarGestaoAutomacaoAvulsas } from "../../application/automacao-avulsas/gestao";
import { adapterConsumidorAvulsas } from "../../domain/automacao-avulsas/condicoes";

/** Porta interna de conferência, sem emitir, confirmar outbox ou iniciar worker.
 * Repetir a mesma leitura não cria dívida, configuração ou ativação. */
export function criarAdapterConferenciaAvulsas(banco: PrismaClient, optIn: boolean) {
  return async (ator: Solicitante, configuracaoId: string) => {
    const capacidade = adapterConsumidorAvulsas(optIn);
    if (!optIn) return { ...capacidade, conferencia: null };
    const conferencia = await criarGestaoAutomacaoAvulsas(banco).conferir(ator, configuracaoId);
    return { ...capacidade, conferencia };
  };
}
