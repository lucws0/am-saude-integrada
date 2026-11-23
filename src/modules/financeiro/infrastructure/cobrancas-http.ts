import "server-only";
import { z } from "zod";
import { autenticarRequest } from "../../../shared/auth/http";
import { SessaoInvalida } from "../../../shared/auth/servico";
import { AcessoNegado } from "../../../shared/auth/policies/erros";
import { obterBanco } from "../../../shared/database/client";
import { ErroHttp, headersPrivados, lerMutacao } from "../../../shared/auth/mutacao";
import { criarOpcoesCobrancas } from "../application/opcoes-cobrancas";
import { criarGestaoCobrancas } from "../application/cobrancas";
import { ConflitoCobranca } from "../domain/comandos-cobrancas";
import { ConflitoFaturamentoSessao } from "../domain/concluir-sessao/decisao";
import { ConflitoPreco } from "../domain/comandos-precos";
import { PrecoNaoConfigurado, PrecoAmbiguo } from "../domain/precos";
const json = (d: unknown, status = 200) => Response.json(d, { status, headers: headersPrivados });
function erro(e: unknown) {
  if (e instanceof SessaoInvalida) return json({ erro: "Sessão inválida ou expirada." }, 401);
  if (e instanceof AcessoNegado) return json({ erro: e.message }, 403);
  if (e instanceof ErroHttp) return json({ erro: e.message }, e.status);
  if (e instanceof ConflitoCobranca || e instanceof ConflitoPreco)
    return json({ erro: e.message, codigo: e.codigo }, 409);
  if (e instanceof ConflitoFaturamentoSessao)
    return json(
      {
        erro: "A sessão mudou ou não está disponível para cobrança. Confira novamente.",
        codigo: "SESSAO_INDISPONIVEL",
      },
      409,
    );
  if (e instanceof PrecoNaoConfigurado || e instanceof PrecoAmbiguo)
    return json({ erro: e.message, codigo: "PRECO_INDISPONIVEL" }, 409);
  if (e instanceof z.ZodError)
    return json(
      {
        erro: "Confira paciente, pagador, vencimento e itens da cobrança.",
        campos: Object.fromEntries(
          e.issues.filter((i) => i.path.length).map((i) => [i.path.join("."), i.message]),
        ),
      },
      400,
    );
  return json(
    {
      erro: "Cobranças temporariamente indisponíveis. Preserve os dados e consulte a lista antes de reenviar.",
    },
    503,
  );
}
export const cobrancasHttp = {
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
            pacienteId: z.uuid().optional(),
            depois: z.uuid().optional(),
          }),
          z.strictObject({ tipo: z.literal("detalhe"), id: z.uuid() }),
          z.strictObject({
            tipo: z.literal("responsaveis"),
            pacienteId: z.uuid(),
            depois: z.uuid().optional(),
          }),
        ])
        .parse(q);
      if (d.tipo === "responsaveis")
        return json(
          await criarOpcoesCobrancas(obterBanco()).responsaveis(ator, {
            pacienteId: d.pacienteId,
            depois: d.depois,
          }),
        );
      const g = criarGestaoCobrancas(obterBanco());
      if (d.tipo === "detalhe") return json(await g.obter(ator, { id: d.id }));
      return json(await g.listar(ator, { pacienteId: d.pacienteId, depois: d.depois }));
    } catch (e) {
      return erro(e);
    }
  },
  async POST(req: Request) {
    try {
      const ator = await autenticarRequest(req),
        entrada = await lerMutacao(req);
      const { acao, usuarioEsperadoId, ...dados } = z
        .object({
          acao: z.enum(["criar", "cancelar", "buscar_pacientes"]),
          usuarioEsperadoId: z
            .uuid()
            .transform((v) => v.toLowerCase())
            .optional(),
        })
        .passthrough()
        .parse(entrada);
      if (usuarioEsperadoId && usuarioEsperadoId !== ator.id) throw new AcessoNegado();
      if (acao === "buscar_pacientes")
        return json(await criarOpcoesCobrancas(obterBanco()).pacientes(ator, dados));
      if (acao === "cancelar")
        return json(await criarGestaoCobrancas(obterBanco()).cancelar(ator, dados));
      return json(await criarGestaoCobrancas(obterBanco()).criar(ator, dados));
    } catch (e) {
      return erro(e);
    }
  },
};
