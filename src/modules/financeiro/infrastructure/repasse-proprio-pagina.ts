import "server-only";
import { notFound } from "next/navigation";
import { obterBanco } from "../../../shared/database/client";
import { autorizar, type Solicitante } from "../../../shared/auth/policies/servidor";
import { AcessoNegado } from "../../../shared/auth/policies/erros";
export async function contextoRepasseProprio(ator: Solicitante) {
  return obterBanco().$transaction(async (tx) => {
    const e = await autorizar(tx, ator, "relatorioProprio", "ler");
    if (!e.proprioProfissional || !e.profissionalId) throw new AcessoNegado();
    const clinica = await tx.clinica.findUniqueOrThrow({
      where: { id: ator.clinicaId },
      select: { fusoHorario: true },
    });
    return { profissionalId: e.profissionalId, fusoHorario: clinica.fusoHorario };
  });
}
export async function podeConsultarRepasseProprio(ator: Solicitante) {
  try {
    await contextoRepasseProprio(ator);
    return true;
  } catch (e) {
    if (e instanceof AcessoNegado) return false;
    throw e;
  }
}
export async function exigirRepasseProprio(ator: Solicitante) {
  try {
    return await contextoRepasseProprio(ator);
  } catch (e) {
    if (e instanceof AcessoNegado) notFound();
    throw e;
  }
}
