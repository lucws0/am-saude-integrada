import "server-only";
import { notFound } from "next/navigation";
import { obterBanco } from "../../../../shared/database/client";
import { AcessoNegado } from "../../../../shared/auth/policies/erros";
import type { Solicitante } from "../../../../shared/auth/policies/servidor";
import { exigirAdminRessarcimento } from "../../application/ressarcimentos-pacotes/servico";
export async function prepararPaginaRessarcimentos(ator: Solicitante) {
  try {
    await obterBanco().$transaction((tx) => exigirAdminRessarcimento(tx, ator));
  } catch (e) {
    if (e instanceof AcessoNegado) notFound();
    throw e;
  }
}
