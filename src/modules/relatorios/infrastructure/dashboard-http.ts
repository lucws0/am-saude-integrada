import "server-only";
import { autenticarRequest } from "../../../shared/auth/http";
import { SessaoInvalida } from "../../../shared/auth/servico";
import { AcessoNegado } from "../../../shared/auth/policies/erros";
import { obterBanco } from "../../../shared/database/client";
import { headersPrivados } from "../../../shared/auth/mutacao";
import { dashboardHttpSchema } from "../domain/conta";
import { criarDashboard } from "../application/dashboard";

const json = (dados: unknown, status = 200) =>
  Response.json(dados, { status, headers: headersPrivados });
export async function dashboardGET(req: Request) {
  try {
    const ator = await autenticarRequest(req);
    const gestao = criarDashboard(obterBanco());
    // Acesso antes de ler a URL; o caso de uso reautoriza sua própria consulta.
    await gestao.contexto(ator);
    const entrada: Record<string, string> = Object.create(null);
    for (const [chave, valor] of new URL(req.url).searchParams) {
      if (Object.hasOwn(entrada, chave))
        return json({ erro: "Informe início e fim, sem parâmetros repetidos." }, 400);
      entrada[chave] = valor;
    }
    const periodo = dashboardHttpSchema.safeParse(entrada);
    if (!periodo.success)
      return json(
        { erro: "Informe datas válidas e ordenadas, em um período de até 366 dias." },
        400,
      );
    const { expectedUserId, ...filtro } = periodo.data;
    if (expectedUserId !== ator.id.toLowerCase())
      return json(
        {
          erro: "A conta mudou. Reabra os indicadores pela sua conta atual.",
          codigo: "CONTA_ALTERADA",
        },
        403,
      );
    return json(await gestao.consultar(ator, filtro));
  } catch (e) {
    if (e instanceof SessaoInvalida) return json({ erro: "Sessão inválida ou expirada." }, 401);
    if (e instanceof AcessoNegado)
      return json({ erro: "Você não tem acesso a estes indicadores." }, 403);
    return json({ erro: "Indicadores temporariamente indisponíveis." }, 503);
  }
}
