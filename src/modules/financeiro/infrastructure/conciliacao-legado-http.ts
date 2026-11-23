import "server-only";
import { z } from "zod";
import { autenticarRequest } from "../../../shared/auth/http";
import { SessaoInvalida } from "../../../shared/auth/servico";
import { AcessoNegado } from "../../../shared/auth/policies/erros";
import { obterBanco } from "../../../shared/database/client";
import { ErroHttp, headersPrivados, lerMutacao } from "../../../shared/auth/mutacao";
import { autorizarPoliticaFaturamento } from "../application/politica-faturamento";
import { criarConciliacaoLegado } from "../application/conciliacao-legado";
import { criarConsultaSessoesConciliacaoLegado } from "../application/sessoes-conciliacao-legado";
import { vinculoAvulsoSchema } from "../domain/concluir-sessao/vinculo-avulso";
import { ConflitoFaturamentoSessao } from "../domain/concluir-sessao/decisao";
import { sqlStateFinanceiro } from "./erros-postgres";

const json = (dados: unknown, status = 200) =>
  Response.json(dados, { status, headers: headersPrivados });
async function preparar(req: Request) {
  const ator = await autenticarRequest(req),
    banco = obterBanco();
  await banco.$transaction((tx) => autorizarPoliticaFaturamento(tx, ator));
  return { ator, banco, conciliacao: criarConciliacaoLegado(banco) };
}
function erro(e: unknown) {
  if (e instanceof SessaoInvalida) return json({ erro: "Sessão inválida ou expirada." }, 401);
  if (e instanceof AcessoNegado) return json({ erro: e.message }, 403);
  if (e instanceof ErroHttp) return json({ erro: e.message }, e.status);
  if (e instanceof z.ZodError)
    return json(
      { erro: "Confira o item, evento, versão da sessão e confirmação do vínculo." },
      400,
    );
  if (e instanceof ConflitoFaturamentoSessao)
    return json({ erro: e.message, codigo: "CONCILIACAO_LEGADO_CONFLITO" }, 409);
  if (["23505", "40001", "40P01", "P0001"].includes(sqlStateFinanceiro(e) ?? ""))
    return json(
      {
        erro: "A conferência mudou. Atualize antes de preparar outro pedido.",
        codigo: "CONCORRENCIA",
      },
      409,
    );
  return json(
    {
      erro: "Conciliação temporariamente indisponível. Preserve o pedido para reenviar sem duplicação.",
    },
    503,
  );
}
export const conciliacaoLegadoHttp = {
  async GET_SESSOES(req: Request) {
    try {
      const { ator, banco } = await preparar(req);
      const q: Record<string, string> = Object.create(null);
      for (const [k, v] of new URL(req.url).searchParams) {
        if (Object.hasOwn(q, k)) throw new ErroHttp(400, "Parâmetro repetido.");
        q[k] = v;
      }
      return json(await criarConsultaSessoesConciliacaoLegado(banco)(ator, q));
    } catch (e) {
      return erro(e);
    }
  },
  async GET(req: Request) {
    try {
      const { ator, conciliacao } = await preparar(req);
      const q: Record<string, string> = Object.create(null);
      for (const [k, v] of new URL(req.url).searchParams) {
        if (Object.hasOwn(q, k)) throw new ErroHttp(400, "Parâmetro repetido.");
        q[k] = v;
      }
      return json(await conciliacao.conferir(ator, q));
    } catch (e) {
      return erro(e);
    }
  },
  async POST(req: Request) {
    try {
      const { ator, conciliacao } = await preparar(req);
      if (new URL(req.url).search) throw new ErroHttp(400, "A ação não aceita parâmetros na URL.");
      const { usuarioEsperadoId, ...d } = vinculoAvulsoSchema
        .extend({
          usuarioEsperadoId: z.uuid().transform((v) => v.toLowerCase()),
        })
        .parse(await lerMutacao(req));
      if (usuarioEsperadoId !== ator.id) throw new AcessoNegado();
      // Precondição HTTP não entra no hash persistido do comando existente.
      return json(await conciliacao.vincular(ator, d));
    } catch (e) {
      return erro(e);
    }
  },
};
