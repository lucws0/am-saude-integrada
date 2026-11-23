import { randomBytes } from "node:crypto";
import { argon2id, hash, verify } from "argon2";

const parametros = { type: argon2id, memoryCost: 19456, timeCost: 2, parallelism: 1 } as const;
let hashSimulado: Promise<string> | undefined;

export { senhaValida } from "./politica-senha";
import { senhaValida } from "./politica-senha";
export async function gerarHashSenha(senha: string) {
  if (!senhaValida(senha))
    throw new Error(
      "A senha deve ter de 8 a 128 caracteres, com ao menos uma letra maiúscula e um símbolo.",
    );
  return hash(senha, parametros);
}
export async function conferirSenha(senha: string, hashSalvo: string | null) {
  // Mesmo trabalho criptográfico para conta ausente/inativa e senha incorreta.
  hashSimulado ??= hash(randomBytes(32).toString("hex"), parametros);
  const simulado = await hashSimulado;
  const utilizavel = hashSalvo?.startsWith("$argon2id$") === true;
  const corresponde = await verify(utilizavel ? hashSalvo! : simulado, senha);
  return utilizavel && corresponde;
}
