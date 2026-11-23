import "server-only";
import { autenticarRequest } from "../../../shared/auth/http";
import { SessaoInvalida } from "../../../shared/auth/servico";
import { AcessoNegado } from "../../../shared/auth/policies/erros";
import { obterBanco } from "../../../shared/database/client";
import { ErroHttp, headersPrivados, lerMutacao } from "../../../shared/auth/mutacao";
import { exportarRelatorioHttpSchema, LimiteExportacaoRelatorio } from "../domain/exportacao";
import { criarExportacaoRelatorios } from "../application/exportacao";
import { TextoRelatorioPdfIncompativel } from "../application/pdf";
const headers = {
  ...headersPrivados,
  "X-Content-Type-Options": "nosniff",
  Vary: "Cookie",
  "Cross-Origin-Resource-Policy": "same-origin",
};
const json = (d: unknown, status: number) => Response.json(d, { status, headers });
function validarEntrada(dados: unknown) {
  const validacao = exportarRelatorioHttpSchema.safeParse(dados);
  if (!validacao.success) throw new ErroHttp(400, "Dados inválidos.");
  return validacao.data;
}
async function exportar(
  ator: Awaited<ReturnType<typeof autenticarRequest>>,
  gestao: ReturnType<typeof criarExportacaoRelatorios>,
  req: Request,
  dados: unknown,
) {
  const { expectedUserId, ...entrada } = validarEntrada(dados);
  if (expectedUserId !== ator.id.toLowerCase())
    return json(
      { erro: "A conta mudou. Reabra Relatórios pela conta atual.", codigo: "CONTA_ALTERADA" },
      403,
    );
  const arquivo = await gestao.gerar(ator, entrada, expectedUserId);
  const atual = await autenticarRequest(req);
  if (atual.id !== ator.id || atual.clinicaId !== ator.clinicaId) throw new AcessoNegado();
  return new Response(arquivo.conteudo, {
    headers: {
      ...headers,
      "Content-Type": entrada.formato === "pdf" ? "application/pdf" : "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${arquivo.nomeArquivo}"`,
      "Content-Length": String(arquivo.tamanhoBytes),
      "X-Exportacao-Correlacao": arquivo.correlacaoId,
      "Content-Security-Policy": "sandbox; default-src 'none'",
    },
  });
}
export async function exportacaoPOST(req: Request) {
  try {
    const ator = await autenticarRequest(req);
    const gestao = criarExportacaoRelatorios(obterBanco());
    await gestao.contexto(ator);
    if (new URL(req.url).search) return json({ erro: "Parâmetros na URL não são aceitos." }, 400);
    return await exportar(ator, gestao, req, await lerMutacao(req));
  } catch (e) {
    if (e instanceof SessaoInvalida) return json({ erro: "Sessão inválida ou expirada." }, 401);
    if (e instanceof AcessoNegado)
      return json({ erro: "Acesso não autorizado para esta exportação." }, 403);
    if (e instanceof TextoRelatorioPdfIncompativel)
      return json(
        {
          erro: "Há caracteres não suportados no PDF. Use a exportação CSV para preservar o texto.",
        },
        422,
      );
    if (e instanceof ErroHttp) return json({ erro: e.message }, e.status);
    if (e instanceof LimiteExportacaoRelatorio) return json({ erro: e.message }, 413);
    return json({ erro: "Não foi possível gerar e auditar o relatório. Tente novamente." }, 503);
  }
}
/** GET permanece apenas para responder a clientes antigos sem gerar relatório nem auditoria. */
export async function exportacaoGET(req: Request) {
  try {
    await autenticarRequest(req);
    return json({ erro: "Use POST para exportar relatórios." }, 405);
  } catch (e) {
    if (e instanceof SessaoInvalida) return json({ erro: "Sessão inválida ou expirada." }, 401);
    return json({ erro: "Não foi possível verificar a sessão." }, 503);
  }
}
