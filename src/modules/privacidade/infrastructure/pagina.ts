import "server-only";
import { notFound } from "next/navigation";
import { obterBanco } from "../../../shared/database/client";
import type { Solicitante } from "../../../shared/auth/policies/servidor";
import { AcessoNegado } from "../../../shared/auth/policies/erros";
import { exigirAdminPrivacidade } from "./acesso";
export async function exigirPaginaPrivacidade(ator: Solicitante) {
  try {
    await obterBanco().$transaction((tx) => exigirAdminPrivacidade(tx, ator));
  } catch (e) {
    if (e instanceof AcessoNegado) notFound();
    throw e;
  }
}
