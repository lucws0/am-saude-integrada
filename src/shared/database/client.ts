import "server-only";
import { criarBanco } from "./conexao";

const estado = globalThis as typeof globalThis & { bancoClinica?: ReturnType<typeof criarBanco> };

/** A conexão só é construída quando um caso de uso a solicita no servidor. */
export function obterBanco() {
  if (!estado.bancoClinica) estado.bancoClinica = criarBanco(process.env.DATABASE_URL ?? "");
  return estado.bancoClinica;
}
