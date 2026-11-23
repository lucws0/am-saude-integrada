import "server-only";
import { notFound } from "next/navigation";
import { podeGerirFinanceiro } from "./pagina";
import { obterBanco } from "../../../shared/database/client";
import type { Solicitante } from "../../../shared/auth/policies/servidor";
import { criarGestaoCaixaDiario } from "../application/caixa/caixa-diario";
export async function exigirAcessoCaixa(ator: Solicitante) {
  if (!(await podeGerirFinanceiro(ator))) notFound();
}
export async function carregarDiaCaixa(ator: Solicitante) {
  await exigirAcessoCaixa(ator);
  return criarGestaoCaixaDiario(obterBanco()).consultarDia(ator, {});
}
