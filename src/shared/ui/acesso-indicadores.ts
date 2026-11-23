import "server-only";
import { obterBanco } from "../database/client";
import type { Solicitante } from "../auth/policies/servidor";
import { AcessoNegado } from "../auth/policies/erros";
import { acessoDashboard } from "../../modules/relatorios/application/acesso";

/** Mesma decisão de escopo usada pelas consultas; a página reautoriza o acesso. */
export async function podeConsultarIndicadores(ator: Solicitante) {
  try {
    await obterBanco().$transaction((tx) => acessoDashboard(tx, ator));
    return true;
  } catch (erro) {
    if (erro instanceof AcessoNegado) return false;
    throw erro;
  }
}
