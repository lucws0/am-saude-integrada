export function senhaValida(senha: unknown): senha is string {
  return (
    typeof senha === "string" &&
    senha.length >= 12 &&
    senha.length <= 128 &&
    new TextEncoder().encode(senha).length <= 512
  );
}
