import "server-only";
import { z } from "zod";
import { autenticarRequest } from "../../../../shared/auth/http";
import { SessaoInvalida } from "../../../../shared/auth/servico";
import { AcessoNegado } from "../../../../shared/auth/policies/erros";
import { ErroHttp, headersPrivados, lerMutacao } from "../../../../shared/auth/mutacao";
import { obterBanco } from "../../../../shared/database/client";
import { criarGestaoAutomacaoAvulsas } from "../../application/automacao-avulsas/gestao";
import { ConflitoAutomacaoAvulsa } from "../../domain/automacao-avulsas/condicoes";
import { ConflitoFaturamentoSessao } from "../../domain/concluir-sessao/decisao";
const json = (d: unknown, status = 200) => Response.json(d, { status, headers: headersPrivados });
function erro(e: unknown) {
  if (e instanceof SessaoInvalida) return json({ erro: "Sessão inválida." }, 401);
  if (e instanceof AcessoNegado) return json({ erro: "Acesso negado." }, 403);
  if (e instanceof ErroHttp) return json({ erro: e.message }, e.status);
  if (e instanceof z.ZodError)
    return json({ erro: "Confira os campos e confirmações obrigatórios." }, 400);
  if (e instanceof ConflitoAutomacaoAvulsa || e instanceof ConflitoFaturamentoSessao)
    return json({ erro: e.message }, 409);
  return json({ erro: "Conferência indisponível. Preserve o pedido para reenviar." }, 503);
}
export async function GET(req: Request) {
  try {
    const ator = await autenticarRequest(req),
      gestao = criarGestaoAutomacaoAvulsas(obterBanco());
    await gestao.autorizar(ator);
    const q: Record<string, string> = Object.create(null);
    for (const [k, v] of new URL(req.url).searchParams) {
      if (Object.hasOwn(q, k)) throw new ErroHttp(400, "Parâmetro repetido.");
      q[k] = v;
    }
    return json(await gestao.listar(ator, q));
  } catch (e) {
    return erro(e);
  }
}
export async function POST(req: Request) {
  try {
    const ator = await autenticarRequest(req),
      gestao = criarGestaoAutomacaoAvulsas(obterBanco());
    await gestao.autorizar(ator);
    if (new URL(req.url).search) throw new ErroHttp(400, "A ação não aceita filtros.");
    const { acao, usuarioEsperadoId, comando } = z
      .strictObject({
        acao: z.enum(["salvar", "conferir", "ativar"]),
        usuarioEsperadoId: z.uuid(),
        comando: z.unknown(),
      })
      .parse(await lerMutacao(req));
    if (usuarioEsperadoId !== ator.id) throw new AcessoNegado();
    if (acao === "salvar") return json(await gestao.salvar(ator, comando));
    if (acao === "ativar") return json(await gestao.ativar(ator, comando));
    const { configuracaoId } = z.strictObject({ configuracaoId: z.uuid() }).parse(comando);
    return json(await gestao.conferir(ator, configuracaoId));
  } catch (e) {
    return erro(e);
  }
}
