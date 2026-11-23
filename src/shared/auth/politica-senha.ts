const MAIUSCULA = /\p{Lu}/u;
const SIMBOLO = /[^\p{L}\p{N}\s]/u;

export function senhaValida(senha: unknown): senha is string {
  return (
    typeof senha === "string" &&
    senha.length >= 8 &&
    senha.length <= 128 &&
    MAIUSCULA.test(senha) &&
    SIMBOLO.test(senha) &&
    new TextEncoder().encode(senha).length <= 512
  );
}
