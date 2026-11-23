import "server-only";
import { z } from "zod";
import { autenticarRequest } from "../../../shared/auth/http";
import { SessaoInvalida } from "../../../shared/auth/servico";
import { AcessoNegado } from "../../../shared/auth/policies/erros";
import {
  ErroHttp,
  headersPrivados,
  lerMutacaoConciliacaoFinanceira,
} from "../../../shared/auth/mutacao";
import { obterBanco } from "../../../shared/database/client";
import { criarConferenciaCorrecoesAvulsas } from "../application/concluir-sessao/conferir-correcoes-avulsas";
import {
  prepararCancelamentoAvulsa,
  criarAprovacaoCancelamentoAvulsa,
  criarCancelamentoAvulsa,
} from "../application/concluir-sessao/cancelar-avulsa";
import {
  criarAprovacaoCancelamentoRecebido,
  criarCancelamentoRecebidoAvulsa,
} from "../application/concluir-sessao/cancelar-recebido-avulsa";
import { criarAprovacaoCorrecaoAvulsa } from "../application/concluir-sessao/compensar-avulsa";
import { criarOperacoesSessao } from "../../agenda/application/operacoes";
import { ErroAgenda } from "../../agenda/domain/configuracao";
import { ConflitoFaturamentoSessao } from "../domain/concluir-sessao/decisao";
import { sqlStateFinanceiro } from "./erros-postgres";
const json = (d: unknown, status = 200) => Response.json(d, { status, headers: headersPrivados });
async function preparar(req: Request) {
  const ator = await autenticarRequest(req),
    banco = obterBanco();
  await banco.$transaction((tx) => prepararCancelamentoAvulsa(tx, ator));
  return { ator, banco };
}
function erro(e: unknown) {
  if (e instanceof SessaoInvalida) return json({ erro: "Sessão inválida ou expirada." }, 401);
  if (e instanceof AcessoNegado) return json({ erro: e.message }, 403);
  if (e instanceof ErroHttp) return json({ erro: e.message }, e.status);
  if (e instanceof ErroAgenda) return json({ erro: e.message, codigo: e.codigo }, e.status);
  if (e instanceof ConflitoFaturamentoSessao)
    return json({ erro: e.message, codigo: "CORRECAO_AVULSA_CONFLITO" }, 409);
  if (e instanceof z.ZodError)
    return json(
      { erro: "Confira sessão, versão, ação, declarações e confirmações do pedido." },
      400,
    );
  if (["23505", "40001", "40P01", "P0001"].includes(sqlStateFinanceiro(e) ?? ""))
    return json(
      {
        erro: "A conferência mudou ou há uma operação concorrente. Atualize os dados antes de preparar outro pedido.",
        codigo: "CONCORRENCIA",
      },
      409,
    );
  return json(
    {
      erro: "Conferência avulsa temporariamente indisponível. Preserve o pedido para retentar sem duplicação.",
    },
    503,
  );
}
export const correcoesAvulsasHttp = {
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
          z.strictObject({ tipo: z.literal("sessoes"), depois: z.uuid().optional() }),
          z.strictObject({ tipo: z.literal("detalhe"), sessaoId: z.uuid() }),
        ])
        .parse(q);
      const consultas = criarConferenciaCorrecoesAvulsas(banco);
      return json(
        d.tipo === "sessoes"
          ? await consultas.listar(ator, { depois: d.depois })
          : await consultas.obter(ator, { sessaoId: d.sessaoId }),
      );
    } catch (e) {
      return erro(e);
    }
  },
  async POST(req: Request, tipo: "cobertura" | "sem-recebimentos" | "recebimentos") {
    try {
      const { ator, banco } = await preparar(req);
      if (new URL(req.url).search) throw new ErroHttp(400, "A ação não aceita parâmetros na URL.");
      const { acao, usuarioEsperadoId, ...d } = z
        .object({
          acao: z.enum(["aprovar", "aplicar"]),
          usuarioEsperadoId: z.uuid().transform((v) => v.toLowerCase()),
        })
        .passthrough()
        .parse(await lerMutacaoConciliacaoFinanceira(req));
      if (usuarioEsperadoId !== ator.id) throw new AcessoNegado();
      if (tipo === "cobertura") {
        if (acao === "aprovar") return json(await criarAprovacaoCorrecaoAvulsa(banco)(ator, d));
        const { sessaoId, ...comando } = z.object({ sessaoId: z.uuid() }).passthrough().parse(d);
        return json(
          await criarOperacoesSessao(banco).executar(ator, sessaoId, {
            ...comando,
            acao: "corrigir",
          }),
        );
      }
      if (tipo === "sem-recebimentos")
        return json(
          acao === "aprovar"
            ? await criarAprovacaoCancelamentoAvulsa(banco)(ator, d)
            : await criarCancelamentoAvulsa(banco)(ator, d),
        );
      return json(
        acao === "aprovar"
          ? await criarAprovacaoCancelamentoRecebido(banco)(ator, d)
          : await criarCancelamentoRecebidoAvulsa(banco)(ator, d),
      );
    } catch (e) {
      return erro(e);
    }
  },
};
