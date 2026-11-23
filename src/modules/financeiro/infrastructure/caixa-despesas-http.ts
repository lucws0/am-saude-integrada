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
import { criarGestaoCaixaDiario } from "../application/caixa/caixa-diario";
import { criarGestaoDespesas } from "../application/caixa/despesas";
import { criarConsultaRecebimentosDiarios } from "../application/caixa/recebimentos-diarios";
import { ConflitoCaixa } from "../domain/caixa-diario";
import { ConflitoDespesa } from "../domain/despesas";
import { sqlStateFinanceiro } from "./erros-postgres";

const json = (dados: unknown, status = 200) =>
  Response.json(dados, { status, headers: headersPrivados });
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
  return valores;
}
function erro(falha: unknown) {
  if (falha instanceof SessaoInvalida) return json({ erro: "Sessão inválida ou expirada." }, 401);
  if (falha instanceof AcessoNegado) return json({ erro: falha.message }, 403);
  if (falha instanceof ErroHttp) return json({ erro: falha.message }, falha.status);
  if (falha instanceof z.ZodError)
    return json({ erro: "Confira os dados e confirmações da operação financeira." }, 400);
  if (falha instanceof ConflitoCaixa || falha instanceof ConflitoDespesa)
    return json({ erro: falha.message, codigo: falha.codigo }, 409);
  if (["23505", "40001", "40P01"].includes(sqlStateFinanceiro(falha) ?? ""))
    return json(
      {
        erro: "Há uma operação concorrente. Consulte o resultado antes de preparar outro pedido.",
        codigo: "CONCORRENCIA",
      },
      409,
    );
  return json(
    {
      erro: "Operação financeira temporariamente indisponível. Preserve o pedido para tentar novamente.",
    },
    503,
  );
}
async function comando(req: Request, usuarioId: string) {
  if (new URL(req.url).search) throw new ErroHttp(400, "A operação não aceita parâmetros na URL.");
  const { usuarioEsperadoId, acao, ...pedido } = z
    .object({ usuarioEsperadoId: z.uuid().transform((v) => v.toLowerCase()), acao: z.string() })
    .passthrough()
    .parse(await lerMutacaoConciliacaoFinanceira(req));
  if (usuarioEsperadoId !== usuarioId) throw new AcessoNegado();
  return { acao, pedido };
}
const consultaCaixa = z.discriminatedUnion("tipo", [
  z.strictObject({ tipo: z.literal("dia"), data: z.iso.date().optional() }),
  z.strictObject({ tipo: z.literal("recebimentos"), data: z.iso.date().optional() }),
  z.strictObject({ tipo: z.literal("conferencia"), caixaId: z.uuid() }),
  z.strictObject({
    tipo: z.literal("ajustes"),
    caixaId: z.uuid(),
    depois: z
      .string()
      .regex(/^[1-9]\d*$/)
      .transform(Number)
      .pipe(z.number().int().min(1))
      .optional(),
  }),
]);
export const caixaHttp = {
  async GET(req: Request) {
    try {
      const { ator, banco } = await preparar(req),
        { tipo, ...pedido } = consultaCaixa.parse(parametros(req));
      const caixa = criarGestaoCaixaDiario(banco);
      if (tipo === "dia") return json(await caixa.consultarDia(ator, pedido));
      if (tipo === "recebimentos")
        return json(await criarConsultaRecebimentosDiarios(banco)(ator, pedido));
      if (tipo === "ajustes") return json(await caixa.historicoAjustes(ator, pedido));
      return json(await caixa.conferir(ator, pedido));
    } catch (falha) {
      return erro(falha);
    }
  },
  async POST(req: Request) {
    try {
      const { ator, banco } = await preparar(req),
        { acao, pedido } = await comando(req, ator.id);
      const caixa = criarGestaoCaixaDiario(banco);
      if (acao === "abrir") return json(await caixa.abrir(ator, pedido));
      if (acao === "fechar") return json(await caixa.fechar(ator, pedido));
      if (acao === "ajustar") return json(await caixa.ajustar(ator, pedido));
      throw new ErroHttp(400, "Ação de caixa inválida.");
    } catch (falha) {
      return erro(falha);
    }
  },
};
const consultaDespesas = z.discriminatedUnion("tipo", [
  z.strictObject({ tipo: z.literal("lista"), depois: z.uuid().optional() }),
  z.strictObject({ tipo: z.literal("detalhe"), despesaId: z.uuid() }),
]);
export const despesasHttp = {
  async GET(req: Request) {
    try {
      const { ator, banco } = await preparar(req),
        { tipo, ...pedido } = consultaDespesas.parse(parametros(req));
      const despesas = criarGestaoDespesas(banco);
      return json(
        tipo === "lista" ? await despesas.listar(ator, pedido) : await despesas.obter(ator, pedido),
      );
    } catch (falha) {
      return erro(falha);
    }
  },
  async POST(req: Request) {
    try {
      const { ator, banco } = await preparar(req),
        { acao, pedido } = await comando(req, ator.id);
      const despesas = criarGestaoDespesas(banco);
      if (acao === "criar") return json(await despesas.criar(ator, pedido));
      if (acao === "liquidar") return json(await despesas.liquidar(ator, pedido));
      throw new ErroHttp(400, "Ação de despesa inválida.");
    } catch (falha) {
      return erro(falha);
    }
  },
};
