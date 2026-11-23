import "server-only";
import { z } from "zod";
import { autenticarRequest } from "../../../shared/auth/http";
import { SessaoInvalida } from "../../../shared/auth/servico";
import { AcessoNegado } from "../../../shared/auth/policies/erros";
import { ErroHttp, headersPrivados, lerMutacao } from "../../../shared/auth/mutacao";
import { obterBanco } from "../../../shared/database/client";
import { criarFilaRelatorios } from "../application/fila";
import { exportarRelatorioHttpSchema } from "../domain/exportacao";
const headers = {
  ...headersPrivados,
  Vary: "Cookie",
  "X-Content-Type-Options": "nosniff",
  "Cross-Origin-Resource-Policy": "same-origin",
};
const json = (dados: unknown, status = 200) => Response.json(dados, { status, headers });
function disponivel() {
  if (process.env.RELATORIOS_FILA_HABILITADA !== "true")
    throw new ErroHttp(503, "Fila indisponível");
}
function falha(e: unknown) {
  if (e instanceof SessaoInvalida) return json({ erro: "Sessão inválida ou expirada." }, 401);
  if (e instanceof AcessoNegado)
    return json({ erro: "Relatório indisponível para esta conta." }, 403);
  if (e instanceof z.ZodError) return json({ erro: "Confira os dados da solicitação." }, 400);
  if (e instanceof ErroHttp) return json({ erro: "Requisição indisponível." }, e.status);
  return json(
    { erro: "Não foi possível concluir. Atualize suas solicitações antes de tentar novamente." },
    503,
  );
}
export async function filaGET(req: Request) {
  try {
    const ator = await autenticarRequest(req);
    disponivel();
    const params = new URL(req.url).searchParams;
    if ([...params.keys()].some((k) => params.getAll(k).length !== 1))
      throw new ErroHttp(400, "Parâmetro repetido");
    const { expectedUserId } = z
      .strictObject({ expectedUserId: z.uuid() })
      .parse(Object.fromEntries(params));
    if (expectedUserId !== ator.id) throw new AcessoNegado();
    const resultado = await criarFilaRelatorios(obterBanco()).listar(ator);
    const atual = await autenticarRequest(req);
    if (atual.id !== ator.id || atual.clinicaId !== ator.clinicaId) throw new AcessoNegado();
    return json(resultado);
  } catch (e) {
    return falha(e);
  }
}
export async function filaPOST(req: Request) {
  try {
    const ator = await autenticarRequest(req);
    disponivel();
    if (new URL(req.url).search) throw new ErroHttp(400, "Query inválida");
    const dados = await lerMutacao(req);
    const { acao, ...entrada } = z
      .object({ acao: z.enum(["solicitar", "baixar"]) })
      .passthrough()
      .parse(dados);
    const conta = z.object({ expectedUserId: z.uuid() }).parse(entrada);
    if (conta.expectedUserId !== ator.id) throw new AcessoNegado();
    const revalidar = async () => {
      const atual = await autenticarRequest(req);
      if (atual.id !== ator.id || atual.clinicaId !== ator.clinicaId) throw new AcessoNegado();
    };
    const fila = criarFilaRelatorios(obterBanco());
    if (acao === "baixar") {
      const c = z.strictObject({ id: z.uuid(), expectedUserId: z.uuid() }).parse(entrada);
      const arquivo = await fila.baixar(ator, c, revalidar);
      return new Response(new Uint8Array(arquivo.conteudo), {
        headers: {
          ...headers,
          "Content-Type": arquivo.formato === "pdf" ? "application/pdf" : "text/csv; charset=utf-8",
          "Content-Disposition": `attachment; filename="${arquivo.nomeArquivo}"`,
          "Content-Length": String(arquivo.tamanhoBytes),
          "Content-Security-Policy": "sandbox; default-src 'none'",
        },
      });
    }
    const c = exportarRelatorioHttpSchema
      .safeExtend({ chave: z.string().regex(/^[a-zA-Z0-9_-]{1,128}$/) })
      .parse(entrada);
    const resultado = await fila.solicitar(ator, { ...c, formato: c.formato ?? "csv" });
    await revalidar();
    return json(resultado, 202);
  } catch (e) {
    return falha(e);
  }
}
