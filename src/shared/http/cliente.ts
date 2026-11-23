export class FalhaRequisicao extends Error {
  status: number;
  constructor(
    mensagem: string,
    status: number,
    readonly codigo?: string,
    readonly campos?: Record<string, string>,
  ) {
    super(mensagem);
    this.status = status;
  }
}
export async function mutacaoJson<T>(
  url: string,
  method: "POST" | "PATCH",
  dados: unknown,
): Promise<T> {
  const csrf = await fetch("/api/auth/csrf", { cache: "no-store" });
  if (!csrf.ok)
    throw new FalhaRequisicao("Acesso temporariamente indisponível. Tente novamente.", csrf.status);
  const { csrfToken } = await csrf.json();
  const resposta = await fetch(url, {
    method,
    headers: { "Content-Type": "application/json", "X-CSRF-Token": csrfToken },
    body: JSON.stringify(dados),
    cache: "no-store",
  });
  const resultado = await resposta.json();
  if (!resposta.ok)
    throw new FalhaRequisicao(
      resultado.erro ?? "Não foi possível concluir a solicitação.",
      resposta.status,
      resultado.codigo,
      resultado.campos,
    );
  return resultado as T;
}
