import "server-only";
import { z } from "zod";
import { autenticarRequest } from "../../../shared/auth/http";
import { SessaoInvalida } from "../../../shared/auth/servico";
import { AcessoNegado } from "../../../shared/auth/policies/erros";
import { obterBanco } from "../../../shared/database/client";
import { ErroHttp, headersPrivados, lerMutacao } from "../../../shared/auth/mutacao";
import { criarGestaoPrecos } from "../application/precos";
import { ConflitoPreco } from "../domain/comandos-precos";
import { PrecoNaoConfigurado, PrecoAmbiguo } from "../domain/precos";
const json = (d: unknown, status = 200) => Response.json(d, { status, headers: headersPrivados });
function erro(e: unknown) {
  if (e instanceof SessaoInvalida) return json({ erro: "Sessão inválida ou expirada." }, 401);
  if (e instanceof AcessoNegado) return json({ erro: e.message }, 403);
  if (e instanceof ErroHttp) return json({ erro: e.message }, e.status);
  if (e instanceof ConflitoPreco) return json({ erro: e.message, codigo: e.codigo }, 409);
  if (e instanceof PrecoNaoConfigurado || e instanceof PrecoAmbiguo)
    return json({ erro: e.message, codigo: "PRECO_INDISPONIVEL" }, 409);
  if (e instanceof z.ZodError)
    return json(
      {
        erro: "Confira os valores e a vigência.",
        campos: Object.fromEntries(
          e.issues.filter((i) => i.path.length).map((i) => [i.path.join("."), i.message]),
        ),
      },
      400,
    );
  return json(
    {
      erro: "Preços temporariamente indisponíveis. Preserve seus campos e tente consultar a lista antes de reenviar.",
    },
    503,
  );
}
export const precosHttp = {
  async GET(req: Request) {
    try {
      const ator = await autenticarRequest(req),
        q: Record<string, string> = Object.create(null);
      for (const [k, v] of new URL(req.url).searchParams) {
        if (Object.hasOwn(q, k)) throw new ErroHttp(400, "Parâmetro repetido.");
        q[k] = v;
      }
      const d = z
        .discriminatedUnion("tipo", [
          z.strictObject({
            tipo: z.literal("lista"),
            servicoId: z.uuid(),
            depois: z.uuid().optional(),
          }),
          z.strictObject({
            tipo: z.literal("opcoes"),
            categoria: z.enum(["servico", "profissional"]),
            servicoId: z.uuid().optional(),
            depois: z.uuid().optional(),
          }),
        ])
        .parse(q);
      const g = criarGestaoPrecos(obterBanco());
      if (d.tipo === "lista") {
        const { tipo, ...dados } = d;
        void tipo;
        return json(await g.listar(ator, dados));
      }
      return json(
        await g.opcoes(ator, { tipo: d.categoria, servicoId: d.servicoId, depois: d.depois }),
      );
    } catch (e) {
      return erro(e);
    }
  },
  async POST(req: Request) {
    try {
      const ator = await autenticarRequest(req),
        entrada = await lerMutacao(req),
        d = z
          .object({ acao: z.enum(["criar", "substituir", "simular"]) })
          .passthrough()
          .parse(entrada),
        g = criarGestaoPrecos(obterBanco());
      if (d.acao === "simular") {
        const { acao, ...dados } = d;
        void acao;
        return json(await g.simular(ator, dados));
      }
      return json(await g.salvar(ator, entrada));
    } catch (e) {
      return erro(e);
    }
  },
};
