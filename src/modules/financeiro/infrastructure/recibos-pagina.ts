import "server-only";
import { podeAcessarRecibos } from "../domain/recibos/acesso";
import { notFound } from "next/navigation";
import { obterBanco } from "@/shared/database/client";
import { autorizar, carregarSujeito, type Solicitante } from "@/shared/auth/policies/servidor";
import { AcessoNegado } from "@/shared/auth/policies/erros";

export async function carregarPaginaRecibos(ator: Solicitante) {
  try {
    const sujeito = await obterBanco().$transaction(async (tx) => {
      await autorizar(tx, ator, "financeiro", "ler");
      return carregarSujeito(tx, ator);
    });
    if (!podeAcessarRecibos(sujeito.perfis, "ler")) notFound();
    return { usuarioId: ator.id, podeCriar: podeAcessarRecibos(sujeito.perfis, "declarar") };
  } catch (erro) {
    if (erro instanceof AcessoNegado) notFound();
    throw erro;
  }
}
export type InicialRecibos = Awaited<ReturnType<typeof carregarPaginaRecibos>>;
