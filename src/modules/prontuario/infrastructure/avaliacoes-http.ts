import "server-only";
import { z } from "zod";
import { autenticarRequest } from "../../../shared/auth/http";
import { SessaoInvalida } from "../../../shared/auth/servico";
import { AcessoNegado } from "../../../shared/auth/policies/erros";
import { ErroHttp, headersPrivados, lerMutacaoClinica } from "../../../shared/auth/mutacao";
import { obterBanco } from "../../../shared/database/client";
import { carregarChaveiro } from "../../../shared/crypto/campos";
import { criarGestaoAvaliacoes } from "../application/avaliacoes";
import { ConflitoAvaliacao } from "../domain/fisioterapia/comandos";
const json = (d: unknown, status = 200) => Response.json(d, { status, headers: headersPrivados });
function erro(e: unknown) {
  if (e instanceof SessaoInvalida) return json({ erro: "Sessão inválida ou expirada." }, 401);
  if (e instanceof AcessoNegado) return json({ erro: e.message }, 403);
  if (e instanceof ErroHttp) return json({ erro: e.message }, e.status);
  if (e instanceof ConflitoAvaliacao) return json({ erro: e.message, codigo: e.codigo }, 409);
  if (e instanceof z.ZodError)
    return json(
      {
        erro: "Confira os campos do registro clínico.",
        campos: Object.fromEntries(
          e.issues
            .filter((i) => i.path.length)
            .map((i) => [i.path.filter((v) => v !== "conteudo").join("."), i.message]),
        ),
      },
      400,
    );
  return json(
    {
      erro: "Registro clínico temporariamente indisponível. Preserve seus campos e tente novamente.",
    },
    503,
  );
}
export async function consultarAvaliacoes(req: Request) {
  try {
    const ator = await autenticarRequest(req),
      mapa: Record<string, string> = Object.create(null);
    for (const [k, v] of new URL(req.url).searchParams) {
      if (Object.hasOwn(mapa, k)) throw new ErroHttp(400, "Parâmetro repetido.");
      mapa[k] = v;
    }
    const d = z
      .discriminatedUnion("tipo", [
        z.strictObject({ tipo: z.literal("registro"), registroId: z.uuid() }),
        z.strictObject({
          tipo: z.literal("sessoes"),
          prontuarioId: z.uuid(),
          depois: z.uuid().optional(),
        }),
        z.strictObject({
          tipo: z.literal("lista"),
          categoria: z.enum(["avaliacao", "acompanhamento"]).optional(),
          prontuarioId: z.uuid(),
          depois: z.uuid().optional(),
        }),
      ])
      .parse(mapa);
    const gestao = criarGestaoAvaliacoes(obterBanco(), carregarChaveiro);
    if (d.tipo === "registro") return json(await gestao.ler(ator, d.registroId));
    if (d.tipo === "sessoes")
      return json(
        await gestao.sessoes(ator, {
          prontuarioId: d.prontuarioId,
          ...(d.depois ? { depois: d.depois } : {}),
        }),
      );
    const { prontuarioId, depois, categoria } = d;
    return json(
      await gestao.listar(ator, {
        prontuarioId,
        ...(depois ? { depois } : {}),
        ...(categoria ? { categoria } : {}),
      }),
    );
  } catch (e) {
    return erro(e);
  }
}
export async function executarAvaliacao(req: Request) {
  try {
    const ator = await autenticarRequest(req),
      dados = await lerMutacaoClinica(req);
    return json(await criarGestaoAvaliacoes(obterBanco(), carregarChaveiro).executar(ator, dados));
  } catch (e) {
    return erro(e);
  }
}
