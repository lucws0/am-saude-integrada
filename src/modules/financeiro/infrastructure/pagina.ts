import "server-only";
import { notFound } from "next/navigation";
import { obterBanco } from "../../../shared/database/client";
import { autorizar, type Solicitante } from "../../../shared/auth/policies/servidor";
import { AcessoNegado } from "../../../shared/auth/policies/erros";
import { criarGestaoCobrancas } from "../application/cobrancas";
import { criarGestaoPrecos } from "../application/precos";
export async function podeGerirFinanceiro(ator: Solicitante) {
  try {
    await obterBanco().$transaction((tx) => autorizar(tx, ator, "financeiro", "ler"));
    return true;
  } catch (e) {
    if (e instanceof AcessoNegado) return false;
    throw e;
  }
}
export async function carregarPrecos(ator: Solicitante) {
  if (!(await podeGerirFinanceiro(ator))) notFound();
  const g = criarGestaoPrecos(obterBanco()),
    [contexto, servicos] = await Promise.all([
      g.contexto(ator),
      g.opcoes(ator, { tipo: "servico" }),
    ]);
  return { ...contexto, servicos };
}
export type InicialPrecos = Awaited<ReturnType<typeof carregarPrecos>>;

export async function carregarCobrancas(ator: Solicitante) {
  if (!(await podeGerirFinanceiro(ator))) notFound();
  const contexto = await criarGestaoPrecos(obterBanco()).contexto(ator);
  const servicos = await criarGestaoPrecos(obterBanco()).opcoes(ator, { tipo: "servico" });
  const lista = await criarGestaoCobrancas(obterBanco()).listar(ator, {});
  return { ...contexto, servicos, lista, usuarioId: ator.id };
}
export type InicialCobrancas = Awaited<ReturnType<typeof carregarCobrancas>>;
