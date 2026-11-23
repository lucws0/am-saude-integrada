import "server-only";
import { notFound } from "next/navigation";
import { obterBanco } from "../../../../shared/database/client";
import {
  autorizar,
  carregarSujeito,
  type Solicitante,
} from "../../../../shared/auth/policies/servidor";
import { AcessoNegado } from "../../../../shared/auth/policies/erros";
export async function prepararPaginaEstornosCompartilhados(ator: Solicitante) {
  try {
    return await obterBanco().$transaction(async (tx) => {
      await autorizar(tx, ator, "financeiro", "ler");
      const s = await carregarSujeito(tx, ator);
      if (!s.perfis.some((p) => p === "admin" || p === "financeiro")) throw new AcessoNegado();
      return { podeAprovar: s.perfis.includes("admin") };
    });
  } catch (e) {
    if (e instanceof AcessoNegado) notFound();
    throw e;
  }
}
