import "server-only";
import type { Prisma } from "../../../shared/database/generated/prisma/client";
import {
  autorizar,
  carregarSujeito,
  type Solicitante,
} from "../../../shared/auth/policies/servidor";
import { AcessoNegado } from "../../../shared/auth/policies/erros";
export async function exigirAdminPrivacidade(tx: Prisma.TransactionClient, ator: Solicitante) {
  await autorizar(tx, ator, "usuarios", "ler");
  if (!(await carregarSujeito(tx, ator)).perfis.includes("admin")) throw new AcessoNegado();
}
