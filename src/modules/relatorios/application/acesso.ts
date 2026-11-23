import type { Prisma } from "../../../shared/database/generated/prisma/client";
import { autorizar, type Solicitante } from "../../../shared/auth/policies/servidor";
import type { Escopo, Recurso } from "../../../shared/auth/policies/matriz";
import { AcessoNegado } from "../../../shared/auth/policies/erros";

async function opcional(tx: Prisma.TransactionClient, ator: Solicitante, recurso: Recurso) {
  try {
    return await autorizar(tx, ator, recurso, "listar");
  } catch (e) {
    if (e instanceof AcessoNegado) return null;
    throw e;
  }
}
export async function acessoDashboard(tx: Prisma.TransactionClient, ator: Solicitante) {
  const operacional = await opcional(tx, ator, "relatorioOperacional");
  const financeiro = await opcional(tx, ator, "relatorioFinanceiro");
  const proprio = operacional ? null : await opcional(tx, ator, "relatorioProprio");
  if (!operacional && !financeiro && !proprio) throw new AcessoNegado();
  if (
    proprio &&
    (!proprio.proprioProfissional || !proprio.profissionalId || !proprio.especialidades.length)
  )
    throw new AcessoNegado();
  return { operacional, financeiro, proprio };
}
export type AcessoDashboard = Awaited<ReturnType<typeof acessoDashboard>>;
export async function revalidarDashboard(
  tx: Prisma.TransactionClient,
  ator: Solicitante,
  acesso: AcessoDashboard,
) {
  for (const anterior of Object.values(acesso).filter((e): e is Escopo => e !== null)) {
    const atual = await autorizar(tx, ator, anterior.recurso, "listar");
    if (
      atual.versaoCredenciais !== anterior.versaoCredenciais ||
      atual.profissionalId !== anterior.profissionalId ||
      atual.especialidades.join(",") !== anterior.especialidades.join(",")
    )
      throw new AcessoNegado();
  }
}
