import "server-only";
import { z } from "zod";
import { autenticarRequest } from "../../../shared/auth/http";
import { SessaoInvalida } from "../../../shared/auth/servico";
import { AcessoNegado } from "../../../shared/auth/policies/erros";
import { autorizar, carregarSujeito } from "../../../shared/auth/policies/servidor";
import { headersPrivados } from "../../../shared/auth/mutacao";
import { obterBanco } from "../../../shared/database/client";
import { podeAcessarRecibos } from "../domain/recibos/acesso";
import { relatarLiberacaoModeloRecibo } from "../domain/recibos/liberacao";

const consulta = z.strictObject({ expectedUserId: z.uuid().transform((v) => v.toLowerCase()) });
const json = (dados: unknown, status = 200) =>
  Response.json(dados, { status, headers: headersPrivados });

export const recibosModelosHttp = {
  async GET(req: Request) {
    try {
      const ator = await autenticarRequest(req);
      const banco = obterBanco();
      await banco.$transaction(async (tx) => {
        await autorizar(tx, ator, "financeiro", "ler");
        const { perfis } = await carregarSujeito(tx, ator);
        if (!podeAcessarRecibos(perfis, "ler")) throw new AcessoNegado();
      });
      const valores: Record<string, string> = Object.create(null);
      for (const [chave, valor] of new URL(req.url).searchParams) {
        if (Object.hasOwn(valores, chave))
          return json({ erro: "Confira os parâmetros da consulta." }, 400);
        valores[chave] = valor;
      }
      const { expectedUserId } = consulta.parse(valores);
      if (expectedUserId !== ator.id) throw new AcessoNegado();
      return json(relatarLiberacaoModeloRecibo());
    } catch (e) {
      if (e instanceof SessaoInvalida) return json({ erro: "Sessão inválida ou expirada." }, 401);
      if (e instanceof AcessoNegado) return json({ erro: "Acesso negado." }, 403);
      if (e instanceof z.ZodError) return json({ erro: "Confira os parâmetros da consulta." }, 400);
      return json({ erro: "Consulta de modelos de recibo temporariamente indisponível." }, 503);
    }
  },
};
