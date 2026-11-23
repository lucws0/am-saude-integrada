import "server-only";
import { z } from "zod";
import { autenticarRequest } from "../../../shared/auth/http";
import { SessaoInvalida } from "../../../shared/auth/servico";
import { AcessoNegado } from "../../../shared/auth/policies/erros";
import { obterBanco } from "../../../shared/database/client";
import { ErroHttp, headersPrivados, lerMutacao } from "../../../shared/auth/mutacao";
import { criarGestaoPagamentos } from "../application/pagamentos";
import { ConflitoPagamento } from "../domain/pagamentos";
const json = (d: unknown, status = 200) => Response.json(d, { status, headers: headersPrivados });
function erro(e: unknown) {
  if (e instanceof SessaoInvalida) return json({ erro: "Sessão inválida ou expirada." }, 401);
  if (e instanceof AcessoNegado) return json({ erro: e.message }, 403);
  if (e instanceof ErroHttp) return json({ erro: e.message }, e.status);
  if (e instanceof ConflitoPagamento) return json({ erro: e.message, codigo: e.codigo }, 409);
  if (e instanceof z.ZodError)
    return json(
      {
        erro: "Confira método, horário e valores. O total deve ser alocado integralmente, sem itens repetidos.",
      },
      400,
    );
  return json(
    {
      erro: "Recebimentos temporariamente indisponíveis. Preserve os dados e reenvie a mesma solicitação para evitar duplicidade.",
    },
    503,
  );
}
export const pagamentosHttp = {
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
              depois: z.uuid().optional(),
              cobrancaId: z.uuid().optional(),
            }),
            z.strictObject({ tipo: z.literal("detalhe"), id: z.uuid() }),
          ])
          .parse(q),
        g = criarGestaoPagamentos(obterBanco());
      if (d.tipo === "detalhe") return json(await g.obter(ator, { id: d.id }));
      return json(await g.listar(ator, { depois: d.depois, cobrancaId: d.cobrancaId }));
    } catch (e) {
      return erro(e);
    }
  },
  async POST(req: Request) {
    try {
      const ator = await autenticarRequest(req),
        entrada = await lerMutacao(req),
        { acao, ...dados } = z
          .object({ acao: z.enum(["registrar", "estornar", "buscar_pendencias"]) })
          .passthrough()
          .parse(entrada),
        g = criarGestaoPagamentos(obterBanco());
      if (acao === "buscar_pendencias") return json(await g.pendencias(ator, dados));
      if (acao === "estornar") return json(await g.estornar(ator, dados));
      return json(await g.registrar(ator, dados));
    } catch (e) {
      return erro(e);
    }
  },
};
