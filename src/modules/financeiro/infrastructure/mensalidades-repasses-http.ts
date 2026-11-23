import "server-only";
import { z } from "zod";
import type { PrismaClient } from "../../../shared/database/generated/prisma/client";
import { autenticarRequest } from "../../../shared/auth/http";
import { SessaoInvalida } from "../../../shared/auth/servico";
import {
  autorizar,
  carregarSujeito,
  type Solicitante,
} from "../../../shared/auth/policies/servidor";
import { AcessoNegado } from "../../../shared/auth/policies/erros";
import { obterBanco } from "../../../shared/database/client";
import {
  ErroHttp,
  headersPrivados,
  lerMutacaoComposicaoMensal,
} from "../../../shared/auth/mutacao";
import { criarGestaoCondicoesMensais } from "../application/repasses/condicoes-mensais";
import { criarGestaoComposicoesMensais } from "../application/repasses/composicoes-mensais";
import { criarGestaoApuracoesMensais } from "../application/repasses/apuracoes-mensais";
import { criarGestaoPoliticasRateio } from "../application/repasses/politicas";
import { ConflitoDeclaracaoMensal } from "../domain/repasses/declaracao-mensal";
import { ConflitoComposicaoMensal } from "../domain/repasses/composicao-mensal";
import { ConflitoApuracaoMensal } from "../domain/repasses/apuracao-mensal";
import { ConflitoPoliticaRateio } from "../domain/repasses/politica";
import { sqlStateFinanceiro } from "./erros-postgres";
const json = (dados: unknown, status = 200) =>
  Response.json(dados, { status, headers: headersPrivados });
export async function carregarPainelMensal(
  banco: PrismaClient,
  ator: Solicitante,
  cobrancaId: string,
) {
  const [condicoes, composicao, apuracao, politica] = await Promise.all([
    criarGestaoCondicoesMensais(banco).conferir(ator, { cobrancaId }),
    criarGestaoComposicoesMensais(banco).conferir(ator, { cobrancaId }),
    criarGestaoApuracoesMensais(banco).conferir(ator, { cobrancaId }),
    criarGestaoPoliticasRateio(banco).conferir(ator, { modalidade: "mensalidade" }),
  ]);
  return { condicoes, composicao, apuracao, politica };
}
const consulta = z
  .strictObject({
    cobrancaId: z.uuid(),
    tipo: z.enum(["conferencia", "condicoes", "composicoes", "apuracoes"]).default("conferencia"),
    depois: z
      .string()
      .regex(/^[1-9]\d*$/)
      .transform(Number)
      .pipe(z.number().int().max(2147483647))
      .optional(),
  })
  .refine((d) => d.tipo !== "conferencia" || d.depois === undefined);
async function preparar(req: Request) {
  const ator = await autenticarRequest(req),
    banco = obterBanco();
  await banco.$transaction((tx) => autorizar(tx, ator, "financeiro", "ler"));
  return { ator, banco };
}
function falha(e: unknown) {
  if (e instanceof SessaoInvalida) return json({ erro: "Sessão inválida ou expirada." }, 401);
  if (e instanceof AcessoNegado)
    return json({ erro: "Você não tem permissão para esta operação." }, 403);
  if (e instanceof ErroHttp) return json({ erro: e.message }, e.status);
  if (e instanceof z.ZodError)
    return json({ erro: "Confira os campos e confirmações da mensalidade." }, 400);
  if (
    e instanceof ConflitoDeclaracaoMensal ||
    e instanceof ConflitoComposicaoMensal ||
    e instanceof ConflitoApuracaoMensal ||
    e instanceof ConflitoPoliticaRateio
  )
    return json({ erro: e.message, codigo: e.codigo }, 409);
  if (["P0001", "23505", "40001", "40P01"].includes(sqlStateFinanceiro(e) ?? ""))
    return json(
      {
        erro: "As fontes ou declarações exigem nova conferência. Confira quantidades, valores e vínculos.",
        codigo: "CONFERENCIA",
      },
      409,
    );
  return json(
    {
      erro: "Operação temporariamente indisponível. Preserve o pedido enviado para tentar novamente.",
    },
    503,
  );
}
export const mensalidadesRepassesHttp = {
  async GET(req: Request) {
    try {
      const { ator, banco } = await preparar(req),
        valores: Record<string, string> = Object.create(null);
      for (const [k, v] of new URL(req.url).searchParams) {
        if (Object.hasOwn(valores, k)) throw new ErroHttp(400, "Parâmetro repetido.");
        valores[k] = v;
      }
      const { tipo, ...pedido } = consulta.parse(valores);
      if (tipo === "conferencia")
        return json(await carregarPainelMensal(banco, ator, pedido.cobrancaId));
      if (tipo === "condicoes")
        return json(await criarGestaoCondicoesMensais(banco).historico(ator, pedido));
      if (tipo === "composicoes")
        return json(await criarGestaoComposicoesMensais(banco).historico(ator, pedido));
      return json(await criarGestaoApuracoesMensais(banco).historico(ator, pedido));
    } catch (e) {
      return falha(e);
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
          acao: z.enum([
            "politica",
            "simular_condicoes",
            "declarar",
            "simular_composicao",
            "aprovar",
            "apurar",
          ]),
        })
        .passthrough()
        .parse(await lerMutacaoComposicaoMensal(req));
      if (usuarioEsperadoId !== ator.id) throw new AcessoNegado();
      await banco.$transaction(async (tx) => {
        await autorizar(
          tx,
          ator,
          "financeiro",
          acao === "apurar"
            ? "criar"
            : ["politica", "declarar", "aprovar"].includes(acao)
              ? "alterar"
              : "ler",
        );
        if (
          ["politica", "declarar", "aprovar"].includes(acao) &&
          !(await carregarSujeito(tx, ator)).perfis.includes("admin")
        )
          throw new AcessoNegado();
      });
      if (acao === "politica") {
        if (pedido.modalidade !== "mensalidade")
          throw new ErroHttp(400, "Informe a modalidade mensalidade.");
        return json(await criarGestaoPoliticasRateio(banco).aprovar(ator, pedido));
      }
      if (acao === "declarar")
        return json(await criarGestaoCondicoesMensais(banco).declarar(ator, pedido));
      if (acao === "simular_condicoes")
        return json(await criarGestaoCondicoesMensais(banco).simular(ator, pedido));
      if (acao === "simular_composicao")
        return json(await criarGestaoComposicoesMensais(banco).simular(ator, pedido));
      if (acao === "aprovar")
        return json(await criarGestaoComposicoesMensais(banco).aprovar(ator, pedido));
      return json(await criarGestaoApuracoesMensais(banco).registrar(ator, pedido));
    } catch (e) {
      return falha(e);
    }
  },
};

export async function podeAdministrarRepassesMensais(ator: Solicitante) {
  return obterBanco().$transaction(async (tx) => {
    await autorizar(tx, ator, "financeiro", "ler");
    return (await carregarSujeito(tx, ator)).perfis.includes("admin");
  });
}
