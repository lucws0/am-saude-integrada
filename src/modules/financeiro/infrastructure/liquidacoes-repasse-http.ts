import "server-only";
import { z } from "zod";
import { autenticarRequest } from "../../../shared/auth/http";
import { SessaoInvalida } from "../../../shared/auth/servico";
import { AcessoNegado } from "../../../shared/auth/policies/erros";
import { autorizar } from "../../../shared/auth/policies/servidor";
import { obterBanco } from "../../../shared/database/client";
import {
  ErroHttp,
  headersPrivados,
  lerMutacaoConciliacaoFinanceira,
} from "../../../shared/auth/mutacao";
import { criarGestaoLiquidacoesRepasse } from "../application/repasses/liquidacoes";
import { ConflitoLiquidacaoRepasse } from "../domain/repasses/comandos-liquidacao";
import { ConflitoDespesa } from "../domain/despesas";
import { ConflitoSaldoRepasse } from "../domain/repasses/liquidacao";
import { sqlStateFinanceiro } from "./erros-postgres";
const json = (dados: unknown, status = 200) =>
  Response.json(dados, { status, headers: headersPrivados });
const consulta = z.discriminatedUnion("tipo", [
  z.strictObject({ tipo: z.literal("profissionais"), depois: z.uuid().optional() }),
  z.strictObject({ tipo: z.literal("conferencia"), profissionalId: z.uuid() }),
  z.strictObject({
    tipo: z.literal("historico"),
    profissionalId: z.uuid(),
    depois: z
      .string()
      .regex(/^[1-9]\d*$/)
      .transform(Number)
      .pipe(z.number().int().min(1).max(2147483647))
      .optional(),
  }),
]);
async function preparar(req: Request) {
  const ator = await autenticarRequest(req),
    banco = obterBanco();
  await banco.$transaction((tx) => autorizar(tx, ator, "financeiro", "ler"));
  return { ator, banco };
}
function parametros(req: Request) {
  const valores: Record<string, string> = Object.create(null);
  for (const [chave, valor] of new URL(req.url).searchParams) {
    if (Object.hasOwn(valores, chave)) throw new ErroHttp(400, "Parâmetro repetido.");
    valores[chave] = valor;
  }
  return consulta.parse(valores);
}
function erro(e: unknown) {
  if (e instanceof SessaoInvalida) return json({ erro: "Sessão inválida ou expirada." }, 401);
  if (e instanceof AcessoNegado) return json({ erro: e.message }, 403);
  if (e instanceof ErroHttp) return json({ erro: e.message }, e.status);
  if (e instanceof z.ZodError)
    return json({ erro: "Confira os dados e a confirmação da liquidação." }, 400);
  if (
    e instanceof ConflitoLiquidacaoRepasse ||
    e instanceof ConflitoSaldoRepasse ||
    e instanceof ConflitoDespesa
  )
    return json({ erro: e.message, codigo: e.codigo }, 409);
  if (["23505", "40001", "40P01"].includes(sqlStateFinanceiro(e) ?? ""))
    return json(
      {
        erro: "Há uma operação concorrente. Confira a posição antes de preparar outro pedido.",
        codigo: "CONCORRENCIA",
      },
      409,
    );
  return json(
    { erro: "Liquidação temporariamente indisponível. Preserve o pedido para tentar novamente." },
    503,
  );
}
export const liquidacoesRepasseHttp = {
  async GET(req: Request) {
    try {
      const { ator, banco } = await preparar(req),
        { tipo, ...pedido } = parametros(req);
      const gestao = criarGestaoLiquidacoesRepasse(banco);
      return json(
        tipo === "profissionais"
          ? await gestao.profissionais(ator, pedido)
          : tipo === "conferencia"
            ? await gestao.conferir(ator, pedido)
            : await gestao.historico(ator, pedido),
      );
    } catch (e) {
      return erro(e);
    }
  },
  async POST(req: Request) {
    try {
      const { ator, banco } = await preparar(req);
      if (new URL(req.url).search)
        throw new ErroHttp(400, "A operação não aceita parâmetros na URL.");
      const { usuarioEsperadoId, acao, ...pedido } = z
        .object({
          usuarioEsperadoId: z.uuid().transform((v) => v.toLowerCase()),
          acao: z.literal("registrar"),
        })
        .passthrough()
        .parse(await lerMutacaoConciliacaoFinanceira(req));
      if (usuarioEsperadoId !== ator.id) throw new AcessoNegado();
      // O envelope HTTP não participa do hash do comando de domínio.
      void acao;
      return json(await criarGestaoLiquidacoesRepasse(banco).registrar(ator, pedido));
    } catch (e) {
      return erro(e);
    }
  },
};
