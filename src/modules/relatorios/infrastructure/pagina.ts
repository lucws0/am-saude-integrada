import "server-only";
import { notFound } from "next/navigation";
import { obterBanco } from "../../../shared/database/client";
import type { Solicitante } from "../../../shared/auth/policies/servidor";
import { AcessoNegado } from "../../../shared/auth/policies/erros";
import { criarDashboard } from "../application/dashboard";

export async function carregarContextoDashboard(ator: Solicitante) {
  try {
    return await criarDashboard(obterBanco()).contexto(ator);
  } catch (e) {
    if (e instanceof AcessoNegado) notFound();
    throw e;
  }
}

export async function carregarContextoRelatorios(ator: Solicitante) {
  const { criarExportacaoRelatorios } = await import("../application/exportacao");
  try {
    return await criarExportacaoRelatorios(obterBanco()).contexto(ator);
  } catch (e) {
    if (e instanceof AcessoNegado) notFound();
    throw e;
  }
}
