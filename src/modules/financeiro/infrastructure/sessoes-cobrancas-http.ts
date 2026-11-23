import "server-only";
import { z } from "zod";
import { autenticarRequest } from "../../../shared/auth/http";
import { SessaoInvalida } from "../../../shared/auth/servico";
import { AcessoNegado } from "../../../shared/auth/policies/erros";
import { obterBanco } from "../../../shared/database/client";
import { ErroHttp, headersPrivados, lerMutacao } from "../../../shared/auth/mutacao";
import {
  autorizarSessoesCobrancas,
  criarConsultaSessoesCobrancas,
} from "../application/sessoes-cobrancas";
import { ConflitoFaturamentoSessao } from "../domain/concluir-sessao/decisao";
import { PrecoNaoConfigurado, PrecoAmbiguo } from "../domain/precos";
const json = (d: unknown, status = 200) => Response.json(d, { status, headers: headersPrivados });
async function preparar(req: Request) {
  const ator = await autenticarRequest(req),
    banco = obterBanco();
  await banco.$transaction((tx) => autorizarSessoesCobrancas(tx, ator));
  return { ator, consulta: criarConsultaSessoesCobrancas(banco) };
}
function erro(e: unknown) {
  if (e instanceof SessaoInvalida) return json({ erro: "Sessão inválida ou expirada." }, 401);
  if (e instanceof AcessoNegado) return json({ erro: e.message }, 403);
  if (e instanceof ErroHttp) return json({ erro: e.message }, e.status);
  if (e instanceof z.ZodError)
    return json({ erro: "Confira paciente, sessão, pagador e vencimento." }, 400);
  if (
    e instanceof ConflitoFaturamentoSessao ||
    e instanceof PrecoNaoConfigurado ||
    e instanceof PrecoAmbiguo
  )
    return json(
      {
        erro: "A sessão não está disponível para nova cobrança. Atualize a conferência de cobertura e preço.",
        codigo: "SESSAO_INDISPONIVEL",
      },
      409,
    );
  return json({ erro: "Consulta de sessões temporariamente indisponível. Tente novamente." }, 503);
}
export const sessoesCobrancasHttp = {
  async GET(req: Request) {
    try {
      const { ator, consulta } = await preparar(req),
        q: Record<string, string> = Object.create(null);
      for (const [k, v] of new URL(req.url).searchParams) {
        if (Object.hasOwn(q, k)) throw new ErroHttp(400, "Parâmetro repetido.");
        q[k] = v;
      }
      return json(await consulta.listar(ator, q));
    } catch (e) {
      return erro(e);
    }
  },
  async POST(req: Request) {
    try {
      const { ator, consulta } = await preparar(req),
        { usuarioEsperadoId, ...d } = z
          .object({
            usuarioEsperadoId: z
              .uuid()
              .transform((v) => v.toLowerCase())
              .optional(),
          })
          .passthrough()
          .parse(await lerMutacao(req));
      if (usuarioEsperadoId && usuarioEsperadoId !== ator.id) throw new AcessoNegado();
      return json(await consulta.conferir(ator, d));
    } catch (e) {
      return erro(e);
    }
  },
};
