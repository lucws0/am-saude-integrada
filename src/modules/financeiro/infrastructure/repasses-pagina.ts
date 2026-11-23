import "server-only";
import { notFound } from "next/navigation";
import { obterBanco } from "../../../shared/database/client";
import { autorizar, type Solicitante } from "../../../shared/auth/policies/servidor";
import { AcessoNegado } from "../../../shared/auth/policies/erros";
export async function exigirAcessoRepasses(ator: Solicitante) {
  try {
    return await obterBanco().$transaction(async (tx) => {
      await autorizar(tx, ator, "financeiro", "ler");
      return tx.clinica.findUniqueOrThrow({
        where: { id: ator.clinicaId },
        select: { fusoHorario: true },
      });
    });
  } catch (e) {
    if (e instanceof AcessoNegado) notFound();
    throw e;
  }
}
