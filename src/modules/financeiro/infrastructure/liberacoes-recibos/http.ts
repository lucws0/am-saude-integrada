import "server-only";
import { z } from "zod";
import { autenticarRequest } from "../../../../shared/auth/http";
import { SessaoInvalida } from "../../../../shared/auth/servico";
import { AcessoNegado } from "../../../../shared/auth/policies/erros";
import { ErroHttp, headersPrivados, lerMutacao } from "../../../../shared/auth/mutacao";
import { obterBanco } from "../../../../shared/database/client";
import {
  criarGestaoLiberacoesRecibos,
  exigirAdminLiberacoes,
} from "../../application/liberacoes-recibos/gestao";
import { comandoSchema, ConflitoLiberacao } from "../../domain/liberacoes-recibos/ciclo";
const envelope = z.strictObject({ expectedUserId: z.uuid(), comando: comandoSchema });
const consulta = z.strictObject({ expectedUserId: z.uuid(), propostaId: z.uuid() });
const json = (dados: unknown, status = 200) =>
  Response.json(dados, { status, headers: headersPrivados });
async function tratar(req: Request, mutacao: boolean) {
  try {
    const ator = await autenticarRequest(req);
    const banco = obterBanco();
    await banco.$transaction((tx) => exigirAdminLiberacoes(tx, ator));
    const gestao = criarGestaoLiberacoesRecibos(banco);
    if (mutacao) {
      const dados = envelope.parse(await lerMutacao(req));
      if (dados.expectedUserId !== ator.id) throw new AcessoNegado();
      return json(await gestao.executar(ator, dados.comando));
    }
    const valores: Record<string, string> = Object.create(null);
    for (const [k, v] of new URL(req.url).searchParams) {
      if (Object.hasOwn(valores, k)) throw new ErroHttp(400, "Consulta inválida.");
      valores[k] = v;
    }
    const dados = consulta.parse(valores);
    if (dados.expectedUserId !== ator.id) throw new AcessoNegado();
    return json(await gestao.consultar(ator, { propostaId: dados.propostaId }));
  } catch (e) {
    if (e instanceof SessaoInvalida) return json({ erro: "Sessão inválida ou expirada." }, 401);
    if (e instanceof AcessoNegado) return json({ erro: "Acesso negado." }, 403);
    if (e instanceof z.ZodError)
      return json({ erro: "Confira os campos e formatos informados." }, 400);
    if (e instanceof ErroHttp) return json({ erro: e.message }, e.status);
    if (
      e instanceof ConflitoLiberacao ||
      (typeof e === "object" && e && "code" in e && e.code === "P2002")
    )
      return json(
        { erro: "Pedido divergente, versão desatualizada ou transição não permitida." },
        409,
      );
    return json(
      {
        erro: "Revisão de recibos temporariamente indisponível. Preserve o pedido para consultar novamente.",
      },
      503,
    );
  }
}
export const liberacoesRecibosHttp = {
  GET: (req: Request) => tratar(req, false),
  POST: (req: Request) => tratar(req, true),
};
