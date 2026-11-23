import "server-only";
import { z } from "zod";
import { obterBanco } from "../../../shared/database/client";
import { autenticarRequest } from "../../../shared/auth/http";
import { SessaoInvalida } from "../../../shared/auth/servico";
import { AcessoNegado } from "../../../shared/auth/policies/erros";
import { headersPrivados } from "../../../shared/auth/mutacao";
import { criarConsultaCalendario } from "../application/calendario";
import { ErroAgenda } from "../domain/configuracao";
export async function GET(req: Request) {
  const json = (d: unknown, status = 200) => Response.json(d, { status, headers: headersPrivados });
  try {
    const ator = await autenticarRequest(req);
    const params = new URL(req.url).searchParams;
    if ([...params.keys()].some((k) => params.getAll(k).length !== 1))
      return json({ erro: "Não repita filtros na consulta." }, 400);
    return json(
      await criarConsultaCalendario(obterBanco()).listar(ator, Object.fromEntries(params)),
    );
  } catch (e) {
    if (e instanceof SessaoInvalida) return json({ erro: "Sessão inválida ou expirada." }, 401);
    if (e instanceof AcessoNegado) return json({ erro: e.message }, 403);
    if (e instanceof ErroAgenda) return json({ erro: e.message, codigo: e.codigo }, e.status);
    if (e instanceof z.ZodError)
      return json({ erro: "Confira a data, a visualização e os filtros." }, 400);
    return json({ erro: "Agenda temporariamente indisponível. Tente novamente." }, 503);
  }
}
