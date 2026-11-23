import "server-only";
import { z } from "zod";
import { autenticarRequest } from "../../../shared/auth/http";
import { SessaoInvalida } from "../../../shared/auth/servico";
import { AcessoNegado } from "../../../shared/auth/policies/erros";
import { ErroHttp, headersPrivados, lerMutacao } from "../../../shared/auth/mutacao";
import { obterBanco } from "../../../shared/database/client";
import {
  autorizarAdminCorrecaoMensal,
  criarConferenciaCorrecoesMensais,
} from "../application/concluir-sessao/conferir-correcoes-mensais";
import { criarAprovacaoCorrecaoMensal } from "../application/concluir-sessao/compensar-mensalidade";
import { ConflitoFaturamentoSessao } from "../domain/concluir-sessao/decisao";
import { sqlStateFinanceiro } from "./erros-postgres";
const json = (d: unknown, status = 200) => Response.json(d, { status, headers: headersPrivados });
function erro(e: unknown) {
  if (e instanceof SessaoInvalida) return json({ erro: "Sessão inválida ou expirada." }, 401);
  if (e instanceof AcessoNegado) return json({ erro: e.message }, 403);
  if (e instanceof ErroHttp) return json({ erro: e.message }, e.status);
  if (e instanceof ConflitoFaturamentoSessao)
    return json({ erro: e.message, codigo: "CORRECAO_MENSAL_CONFLITO" }, 409);
  if (e instanceof z.ZodError)
    return json(
      { erro: "Confira sessão, versão, destino, confirmação da mensalidade e solicitação." },
      400,
    );
  if (["23505", "40001", "40P01"].includes(sqlStateFinanceiro(e) ?? ""))
    return json(
      {
        erro: "Operação concorrente ou solicitação já utilizada. Consulte a conferência antes de reenviar.",
        codigo: "CONCORRENCIA",
      },
      409,
    );
  return json(
    {
      erro: "Correções mensais temporariamente indisponíveis. Preserve os dados e reenvie a mesma solicitação para evitar duplicidade.",
    },
    503,
  );
}
async function preparar(req: Request) {
  const ator = await autenticarRequest(req),
    banco = obterBanco();
  await banco.$transaction((tx) => autorizarAdminCorrecaoMensal(tx, ator));
  return { ator, banco };
}
export const correcoesMensaisHttp = {
  async GET(req: Request) {
    try {
      const { ator, banco } = await preparar(req),
        q: Record<string, string> = Object.create(null);
      for (const [k, v] of new URL(req.url).searchParams) {
        if (Object.hasOwn(q, k)) throw new ErroHttp(400, "Parâmetro repetido.");
        q[k] = v;
      }
      const d = z
        .discriminatedUnion("tipo", [
          z.strictObject({
            tipo: z.literal("sessoes"),
            contratoId: z.uuid(),
            depois: z.uuid().optional(),
          }),
          z.strictObject({ tipo: z.literal("detalhe"), sessaoId: z.uuid() }),
          z.strictObject({
            tipo: z.literal("historico"),
            sessaoId: z.uuid(),
            depois: z.uuid().optional(),
          }),
        ])
        .parse(q);
      const consultas = criarConferenciaCorrecoesMensais(banco);
      if (d.tipo === "sessoes")
        return json(await consultas.listar(ator, { contratoId: d.contratoId, depois: d.depois }));
      if (d.tipo === "historico")
        return json(await consultas.historico(ator, { sessaoId: d.sessaoId, depois: d.depois }));
      return json(await consultas.obter(ator, { sessaoId: d.sessaoId }));
    } catch (e) {
      return erro(e);
    }
  },
  async POST(req: Request) {
    try {
      const { ator, banco } = await preparar(req),
        entrada = await lerMutacao(req);
      const { acao, usuarioEsperadoId, ...d } = z
        .object({
          acao: z.literal("aprovar"),
          usuarioEsperadoId: z
            .uuid()
            .transform((id) => id.toLowerCase())
            .optional(),
        })
        .passthrough()
        .parse(entrada);
      void acao;
      if (usuarioEsperadoId && usuarioEsperadoId !== ator.id) throw new AcessoNegado();
      return json(await criarAprovacaoCorrecaoMensal(banco)(ator, d));
    } catch (e) {
      return erro(e);
    }
  },
};
