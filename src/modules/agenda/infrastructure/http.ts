import "server-only";
import { z } from "zod";
import { obterBanco } from "../../../shared/database/client";
import { autenticarRequest } from "../../../shared/auth/http";
import { SessaoInvalida } from "../../../shared/auth/servico";
import { AcessoNegado } from "../../../shared/auth/policies/erros";
import { ErroHttp, headersPrivados, lerMutacao } from "../../../shared/auth/mutacao";
import { criarConfiguracaoAgenda } from "../application/configuracao";
import { ErroAgenda } from "../domain/configuracao";
const json = (d: unknown, status = 200) => Response.json(d, { status, headers: headersPrivados });
function erro(e: unknown) {
  if (e instanceof SessaoInvalida) return json({ erro: "Sessão inválida ou expirada." }, 401);
  if (e instanceof AcessoNegado) return json({ erro: e.message }, 403);
  if (e instanceof ErroAgenda) return json({ erro: e.message, codigo: e.codigo }, e.status);
  if (e instanceof ErroHttp) return json({ erro: e.message }, e.status);
  if (e instanceof z.ZodError)
    return json(
      {
        erro:
          e.issues.find((i) => i.code === "custom")?.message ??
          "Confira os campos, horários e a versão do cadastro.",
      },
      400,
    );
  if (e && typeof e === "object" && "code" in e && e.code === "P2002")
    return json({ erro: "Já existe cadastro com esse nome na clínica." }, 409);
  return json({ erro: "Configuração temporariamente indisponível." }, 503);
}
export async function listar(req: Request) {
  try {
    const ator = await autenticarRequest(req);
    return json(
      await criarConfiguracaoAgenda(obterBanco()).listar(
        ator,
        Object.fromEntries(new URL(req.url).searchParams),
      ),
    );
  } catch (e) {
    return erro(e);
  }
}
export async function salvar(req: Request) {
  try {
    const ator = await autenticarRequest(req);
    return json(await criarConfiguracaoAgenda(obterBanco()).salvar(ator, await lerMutacao(req)));
  } catch (e) {
    return erro(e);
  }
}
export async function disponibilidade(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const ator = await autenticarRequest(req);
    return json(
      await criarConfiguracaoAgenda(obterBanco()).disponibilidade(
        ator,
        (await ctx.params).id,
        Object.fromEntries(new URL(req.url).searchParams),
      ),
    );
  } catch (e) {
    return erro(e);
  }
}
