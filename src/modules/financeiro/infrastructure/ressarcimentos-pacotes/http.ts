import "server-only";
import { z } from "zod";
import { autenticarRequest } from "../../../../shared/auth/http";
import { SessaoInvalida } from "../../../../shared/auth/servico";
import { AcessoNegado } from "../../../../shared/auth/policies/erros";
import { ErroHttp, headersPrivados, lerMutacao } from "../../../../shared/auth/mutacao";
import { obterBanco } from "../../../../shared/database/client";
import { criarRessarcimentosPacotes } from "../../application/ressarcimentos-pacotes/servico";
import { ConflitoRessarcimento } from "../../domain/ressarcimentos-pacotes/contratos";
import { sqlStateFinanceiro } from "../erros-postgres";
const json = (d: unknown, status = 200) => Response.json(d, { status, headers: headersPrivados });
export function erroRessarcimento(e: unknown) {
  if (e instanceof SessaoInvalida) return json({ erro: "Sessão inválida ou expirada." }, 401);
  if (e instanceof AcessoNegado) return json({ erro: "Acesso negado." }, 403);
  if (e instanceof ErroHttp) return json({ erro: e.message }, e.status);
  if (e instanceof z.ZodError)
    return json(
      { erro: "Confira identificadores, centavos inteiros, referências e confirmações." },
      400,
    );
  if (e instanceof ConflitoRessarcimento) return json({ erro: e.message, codigo: e.codigo }, 409);
  if (["23505", "40001", "40P01", "P0001", "23514"].includes(sqlStateFinanceiro(e) ?? ""))
    return json(
      {
        erro: "A conferência mudou. Atualize antes de preparar outro pedido.",
        codigo: "CONCORRENCIA",
      },
      409,
    );
  return json({ erro: "Conferência indisponível. Preserve a solicitação para retentar." }, 503);
}
export const ressarcimentosPacotesHttp = {
  async GET(req: Request) {
    try {
      const ator = await autenticarRequest(req),
        q: Record<string, string> = Object.create(null);
      for (const [k, v] of new URL(req.url).searchParams) {
        if (Object.hasOwn(q, k)) throw new ErroHttp(400, "Parâmetro repetido.");
        q[k] = v;
      }
      return json(await criarRessarcimentosPacotes(obterBanco()).conferir(ator, q));
    } catch (e) {
      return erroRessarcimento(e);
    }
  },
  async POST(req: Request) {
    try {
      const ator = await autenticarRequest(req);
      if (new URL(req.url).search) throw new ErroHttp(400, "A ação não aceita parâmetros na URL.");
      const { acao, usuarioEsperadoId, ...dados } = z
        .object({
          acao: z.enum(["solicitar", "aprovar"]),
          usuarioEsperadoId: z.uuid().transform((v) => v.toLowerCase()),
        })
        .passthrough()
        .parse(await lerMutacao(req));
      if (usuarioEsperadoId !== ator.id) throw new AcessoNegado();
      const servico = criarRessarcimentosPacotes(obterBanco());
      return json(await servico[acao](ator, dados));
    } catch (e) {
      return erroRessarcimento(e);
    }
  },
};
