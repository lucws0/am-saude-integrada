import "server-only";
import { z } from "zod";
import { autenticarRequest } from "../../../shared/auth/http";
import { SessaoInvalida } from "../../../shared/auth/servico";
import { AcessoNegado } from "../../../shared/auth/policies/erros";
import { autorizar } from "../../../shared/auth/policies/servidor";
import { obterBanco } from "../../../shared/database/client";
import { ErroHttp, headersPrivados } from "../../../shared/auth/mutacao";
import { criarConsultaRepasseProprio } from "../application/repasses/proprio";

const json = (dados: unknown, status = 200) =>
  Response.json(dados, { status, headers: headersPrivados });
const consulta = z.discriminatedUnion("tipo", [
  z.strictObject({ tipo: z.literal("saldo") }),
  z.strictObject({
    tipo: z.literal("historico"),
    depois: z
      .string()
      .regex(/^[1-9]\d*$/)
      .transform(Number)
      .pipe(z.number().int().min(1).max(2147483647))
      .optional(),
  }),
]);
function parametros(req: Request) {
  const valores: Record<string, string> = Object.create(null);
  for (const [chave, valor] of new URL(req.url).searchParams) {
    if (chave !== "tipo" && chave !== "depois") throw new ErroHttp(400, "Parâmetro desconhecido.");
    if (Object.hasOwn(valores, chave)) throw new ErroHttp(400, "Parâmetro repetido.");
    valores[chave] = valor;
  }
  return consulta.parse(valores);
}
export async function consultarRepasseProprioHttp(req: Request) {
  try {
    const ator = await autenticarRequest(req),
      banco = obterBanco();
    await banco.$transaction((tx) => autorizar(tx, ator, "relatorioProprio", "ler"));
    const { tipo, ...pedido } = parametros(req),
      servico = criarConsultaRepasseProprio(banco);
    return json(
      tipo === "saldo" ? await servico.saldo(ator, pedido) : await servico.historico(ator, pedido),
    );
  } catch (e) {
    if (e instanceof SessaoInvalida) return json({ erro: "Sessão inválida ou expirada." }, 401);
    if (e instanceof AcessoNegado) return json({ erro: e.message }, 403);
    if (e instanceof ErroHttp) return json({ erro: e.message }, e.status);
    if (e instanceof z.ZodError)
      return json({ erro: "Confira os parâmetros da consulta de repasses." }, 400);
    return json(
      { erro: "Consulta de repasses temporariamente indisponível. Tente novamente." },
      503,
    );
  }
}
