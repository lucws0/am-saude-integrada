import "server-only";
import { z } from "zod";
import { autenticarRequest } from "../../../shared/auth/http";
import { SessaoInvalida } from "../../../shared/auth/servico";
import { autorizar } from "../../../shared/auth/policies/servidor";
import { AcessoNegado } from "../../../shared/auth/policies/erros";
import { headersPrivados } from "../../../shared/auth/mutacao";
import { obterBanco } from "../../../shared/database/client";
import { consultaInadimplenciaSchema } from "../domain/inadimplencia";
import { criarConsultaInadimplencia } from "../application/inadimplencia";

const json = (dados: unknown, status = 200) =>
  Response.json(dados, { status, headers: headersPrivados });
const parametrosInvalidos = () =>
  json({ erro: "Confira os IDs, o período de vencimento e o método da consulta." }, 400);

export const inadimplenciaHttp = {
  async GET(req: Request) {
    try {
      const ator = await autenticarRequest(req);
      const banco = obterBanco();
      // Sessão e perfil vêm do servidor, antes de ler qualquer parâmetro.
      await banco.$transaction((tx) => autorizar(tx, ator, "financeiro", "listar"));
      const consulta: Record<string, string> = Object.create(null);
      for (const [chave, valor] of new URL(req.url).searchParams) {
        if (Object.hasOwn(consulta, chave)) return parametrosInvalidos();
        consulta[chave] = valor;
      }
      const filtro = consultaInadimplenciaSchema.parse(consulta);
      return json(await criarConsultaInadimplencia(banco).listar(ator, filtro));
    } catch (erro) {
      if (erro instanceof SessaoInvalida)
        return json({ erro: "Sessão inválida ou expirada." }, 401);
      if (erro instanceof AcessoNegado)
        return json({ erro: "Você não tem permissão para esta operação." }, 403);
      if (erro instanceof z.ZodError) return parametrosInvalidos();
      return json({ erro: "Consulta de inadimplência temporariamente indisponível." }, 503);
    }
  },
};
