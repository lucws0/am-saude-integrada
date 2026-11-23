import "server-only";
import { notFound } from "next/navigation";
import type { Solicitante } from "../../../../shared/auth/policies/servidor";
import { AcessoNegado } from "../../../../shared/auth/policies/erros";
import { obterBanco } from "../../../../shared/database/client";
import { criarGestaoAutomacaoAvulsas } from "../../application/automacao-avulsas/gestao";
export async function carregarAutomacaoAvulsas(ator: Solicitante) {
  try {
    return await criarGestaoAutomacaoAvulsas(obterBanco()).listar(ator);
  } catch (e) {
    if (e instanceof AcessoNegado) notFound();
    throw e;
  }
}
