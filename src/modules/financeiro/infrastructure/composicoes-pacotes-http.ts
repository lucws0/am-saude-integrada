import "server-only";
import { z } from "zod";
import { autenticarRequest } from "../../../shared/auth/http";
import { SessaoInvalida } from "../../../shared/auth/servico";
import { AcessoNegado } from "../../../shared/auth/policies/erros";
import { autorizar, carregarSujeito } from "../../../shared/auth/policies/servidor";
import { obterBanco } from "../../../shared/database/client";
import {
  ErroHttp,
  headersPrivados,
  lerMutacaoComposicaoPacote,
} from "../../../shared/auth/mutacao";
import { criarGestaoComposicoesPacotes } from "../application/repasses/composicoes-pacotes";
import { ConflitoComposicaoPacote } from "../domain/repasses/composicao-pacote";
import { sqlStateFinanceiro } from "./erros-postgres";
const json = (dados: unknown, status = 200) =>
  Response.json(dados, { status, headers: headersPrivados });
const consulta = z
  .strictObject({
    tipo: z.enum(["conferencia", "historico"]),
    cobrancaId: z.uuid(),
    depois: z
      .string()
      .regex(/^[1-9]\d*$/)
      .transform(Number)
      .pipe(z.number().int().min(1).max(2147483647))
      .optional(),
  })
  .refine((d) => d.tipo === "historico" || d.depois === undefined);
async function preparar(req: Request, escrita = false) {
  const ator = await autenticarRequest(req),
    banco = obterBanco();
  await banco.$transaction(async (tx) => {
    await autorizar(tx, ator, "financeiro", "ler");
    if (escrita && !(await carregarSujeito(tx, ator)).perfis.includes("admin"))
      throw new AcessoNegado();
  });
  return { ator, banco };
}
function erro(e: unknown) {
  if (e instanceof SessaoInvalida) return json({ erro: "Sessão inválida ou expirada." }, 401);
  if (e instanceof AcessoNegado) return json({ erro: "Acesso negado." }, 403);
  if (e instanceof ErroHttp) return json({ erro: e.message }, e.status);
  if (e instanceof z.ZodError)
    return json({ erro: "Confira os dados e as confirmações do pacote." }, 400);
  if (e instanceof ConflitoComposicaoPacote)
    return json({ erro: e.message, codigo: e.codigo }, 409);
  if (["23505", "40001", "40P01"].includes(sqlStateFinanceiro(e) ?? ""))
    return json({ erro: "Operação concorrente. Confira novamente.", codigo: "CONCORRENCIA" }, 409);
  return json(
    { erro: "Operação temporariamente indisponível. Preserve o pedido para tentar novamente." },
    503,
  );
}
export const composicoesPacotesHttp = {
  async GET(req: Request) {
    try {
      const { ator, banco } = await preparar(req);
      const valores: Record<string, string> = Object.create(null);
      for (const [k, v] of new URL(req.url).searchParams) {
        if (Object.hasOwn(valores, k)) throw new ErroHttp(400, "Parâmetro repetido.");
        valores[k] = v;
      }
      const { tipo, ...pedido } = consulta.parse(valores);
      const gestao = criarGestaoComposicoesPacotes(banco);
      return json(
        tipo === "conferencia"
          ? await gestao.conferir(ator, pedido)
          : await gestao.historico(ator, pedido),
      );
    } catch (e) {
      return erro(e);
    }
  },
  async POST(req: Request) {
    try {
      const { ator, banco } = await preparar(req, true);
      if (new URL(req.url).search)
        throw new ErroHttp(400, "A operação não aceita parâmetros na URL.");
      const { usuarioEsperadoId, acao, ...pedido } = z
        .object({
          usuarioEsperadoId: z.uuid().transform((v) => v.toLowerCase()),
          acao: z.enum(["simular", "aprovar"]),
        })
        .passthrough()
        .parse(await lerMutacaoComposicaoPacote(req));
      if (usuarioEsperadoId !== ator.id) throw new AcessoNegado();
      const gestao = criarGestaoComposicoesPacotes(banco);
      return json(
        acao === "simular"
          ? await gestao.simular(ator, pedido)
          : await gestao.aprovar(ator, pedido),
      );
    } catch (e) {
      return erro(e);
    }
  },
};

/** Perfil carregado no servidor; não aceita declaração de perfil do cliente. */
export async function podeAdministrarPacotes(
  ator: import("../../../shared/auth/policies/servidor").Solicitante,
) {
  return obterBanco().$transaction(async (tx) => {
    await autorizar(tx, ator, "financeiro", "ler");
    return (await carregarSujeito(tx, ator)).perfis.includes("admin");
  });
}
