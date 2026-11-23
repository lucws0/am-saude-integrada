import "server-only";
import { notFound } from "next/navigation";
import { obterBanco } from "../../../shared/database/client";
import { autorizar, type Solicitante } from "../../../shared/auth/policies/servidor";
import { AcessoNegado } from "../../../shared/auth/policies/erros";
import { criarGestaoPagamentos } from "../application/pagamentos";
export async function podeReceber(ator: Solicitante) {
  try {
    await obterBanco().$transaction((tx) => autorizar(tx, ator, "recebimento", "listar"));
    return true;
  } catch (e) {
    if (e instanceof AcessoNegado) return false;
    throw e;
  }
}
export async function carregarRecebimentos(ator: Solicitante) {
  if (!(await podeReceber(ator))) notFound();
  const g = criarGestaoPagamentos(obterBanco()),
    contexto = await g.contexto(ator),
    pendencias = await g.pendencias(ator, {}),
    lista = await g.listar(ator, {});
  return { ...contexto, pendencias, lista };
}
export type InicialRecebimentos = Awaited<ReturnType<typeof carregarRecebimentos>>;
