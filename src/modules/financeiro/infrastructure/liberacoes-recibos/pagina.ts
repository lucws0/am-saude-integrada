import "server-only";
import { notFound } from "next/navigation";
import { obterBanco } from "../../../../shared/database/client";
import { AcessoNegado } from "../../../../shared/auth/policies/erros";
import type { Solicitante } from "../../../../shared/auth/policies/servidor";
import { exigirAdminLiberacoes } from "../../application/liberacoes-recibos/gestao";
export async function carregarPaginaLiberacoes(ator: Solicitante) {
  try {
    await obterBanco().$transaction((tx) => exigirAdminLiberacoes(tx, ator));
  } catch (e) {
    if (e instanceof AcessoNegado) notFound();
    throw e;
  }
  return { usuarioId: ator.id };
}
