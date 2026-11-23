import "server-only";
import { NextRequest } from "next/server";
import { configuracaoAuth } from "./configuracao";
import { csrfValido } from "./csrf";
export class ErroHttp extends Error {
  status: number;
  constructor(status: number, mensagem: string) {
    super(mensagem);
    this.status = status;
  }
}
export const headersPrivados = {
  "Cache-Control": "private, no-store",
  "Referrer-Policy": "no-referrer",
};
export async function lerMutacao(request: Request): Promise<unknown> {
  return lerJsonProtegido(request, 8192);
}
/** Até cem declarações financeiras estritas, sem arquivos ou conteúdo clínico. */
export async function lerMutacaoConciliacaoFinanceira(request: Request): Promise<unknown> {
  return lerJsonProtegido(request, 32768);
}
/** Composição com até 500 vínculos UUID; preserva o limite das demais mutações. */
export async function lerMutacaoComposicaoPacote(request: Request): Promise<unknown> {
  return lerJsonProtegido(request, 65536);
}
/** Até mil unidades com bases/comissões explícitas; sem arquivos. */
export async function lerMutacaoComposicaoMensal(request: Request): Promise<unknown> {
  return lerJsonProtegido(request, 262144);
}
/** Limite reservado aos comandos clínicos: 24 KiB de conteúdo mais o envelope JSON. */
export async function lerMutacaoClinica(request: Request): Promise<unknown> {
  return lerJsonProtegido(request, 32768);
}
async function lerJsonProtegido(request: Request, limite: number): Promise<unknown> {
  const config = configuracaoAuth();
  // Cookies/cabeçalhos não precisam transferir o stream do corpo para outro Request.
  const req = new NextRequest(request.url, { headers: request.headers });
  if (
    req.headers.get("origin") !== config.origem ||
    !csrfValido(
      req.cookies.get(config.cookies.csrfToken.name)?.value,
      req.headers.get("x-csrf-token"),
      config.secret,
    )
  )
    throw new ErroHttp(403, "Requisição inválida. Atualize a página e tente novamente.");
  if (req.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json")
    throw new ErroHttp(415, "Envie dados no formato JSON.");
  const leitor = request.body?.getReader();
  let tamanho = 0;
  const partes: Uint8Array[] = [];
  if (leitor)
    for (;;) {
      const { value, done } = await leitor.read();
      if (done) break;
      tamanho += value.byteLength;
      if (tamanho > limite) {
        void leitor.cancel();
        throw new ErroHttp(413, "Dados excedem o tamanho permitido.");
      }
      partes.push(value);
    }
  try {
    return JSON.parse(Buffer.concat(partes).toString("utf8"));
  } catch {
    throw new ErroHttp(400, "Dados inválidos.");
  }
}
