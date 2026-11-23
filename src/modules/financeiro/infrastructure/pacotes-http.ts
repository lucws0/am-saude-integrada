import "server-only";
import { z } from "zod";
import { autenticarRequest } from "../../../shared/auth/http";
import { SessaoInvalida } from "../../../shared/auth/servico";
import { AcessoNegado } from "../../../shared/auth/policies/erros";
import { obterBanco } from "../../../shared/database/client";
import { ErroHttp, headersPrivados, lerMutacao } from "../../../shared/auth/mutacao";
import { criarGestaoPacotes } from "../application/pacotes";
import { criarConsultaPacotes } from "../application/consultas-pacotes";
import { criarGestaoCreditosPacotes } from "../application/creditos-pacotes";
import { criarAprovacaoAjustePacote } from "../application/ajustes-pacotes";
import { criarOpcoesCobrancas } from "../application/opcoes-cobrancas";
import { ConflitoSaldoPacote } from "../domain/pacotes/saldo";
import { ConflitoCobranca } from "../domain/comandos-cobrancas";
import { ConflitoPreco } from "../domain/comandos-precos";
import { PrecoNaoConfigurado, PrecoAmbiguo } from "../domain/precos";
import { sqlStateFinanceiro } from "./erros-postgres";
const json = (d: unknown, status = 200) => Response.json(d, { status, headers: headersPrivados });
function erro(e: unknown) {
  if (e instanceof SessaoInvalida) return json({ erro: "Sessão inválida ou expirada." }, 401);
  if (e instanceof AcessoNegado) return json({ erro: e.message }, 403);
  if (e instanceof ErroHttp) return json({ erro: e.message }, e.status);
  if (e instanceof ConflitoSaldoPacote)
    return json({ erro: e.message, codigo: "PACOTE_CONFLITO" }, 409);
  if (e instanceof ConflitoCobranca || e instanceof ConflitoPreco)
    return json({ erro: e.message, codigo: e.codigo }, 409);
  if (e instanceof PrecoNaoConfigurado || e instanceof PrecoAmbiguo)
    return json({ erro: e.message, codigo: "PRECO_INDISPONIVEL" }, 409);
  if (e instanceof z.ZodError)
    return json(
      {
        erro: "Confira paciente, serviço, profissional, quantidade, datas e dados da solicitação.",
      },
      400,
    );
  if (["23505", "40001", "40P01"].includes(sqlStateFinanceiro(e) ?? ""))
    return json(
      {
        erro: "Solicitação já utilizada ou operação concorrente. Consulte o registro antes de reenviar.",
        codigo: "CONCORRENCIA",
      },
      409,
    );
  return json(
    {
      erro: "Pacotes temporariamente indisponíveis. Preserve os dados e reenvie a mesma solicitação para evitar duplicidade.",
    },
    503,
  );
}
export const pacotesHttp = {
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
            tipo: z.literal("sessoes"),
            pacoteId: z.uuid(),
            categoria: z.enum(["disponiveis", "reservadas"]),
            depois: z.uuid().optional(),
          }),
          z.strictObject({
            tipo: z.literal("ajustes"),
            pacoteId: z.uuid(),
            depois: z.uuid().optional(),
          }),
          z.strictObject({
            tipo: z.literal("movimentos"),
            pacoteId: z.uuid(),
            depois: z.uuid().optional(),
          }),
        ])
        .parse(q);
      const banco = obterBanco();
      if (d.tipo === "sessoes")
        return json(
          await criarConsultaPacotes(banco).sessoes(ator, {
            pacoteId: d.pacoteId,
            categoria: d.categoria,
            depois: d.depois,
          }),
        );
      if (d.tipo === "detalhe")
        return json(await criarGestaoPacotes(banco).obter(ator, { id: d.id }));
      if (d.tipo === "ajustes")
        return json(
          await criarConsultaPacotes(banco).ajustes(ator, {
            pacoteId: d.pacoteId,
            depois: d.depois,
          }),
        );
      if (d.tipo === "movimentos")
        return json(
          await criarConsultaPacotes(banco).movimentos(ator, {
            pacoteId: d.pacoteId,
            depois: d.depois,
          }),
        );
      return json(
        await criarConsultaPacotes(banco).listar(ator, {
          pacienteId: d.pacienteId,
          depois: d.depois,
        }),
      );
    } catch (e) {
      return erro(e);
    }
  },
  async POST(req: Request) {
    try {
      const ator = await autenticarRequest(req),
        entrada = await lerMutacao(req);
      const { acao, ...dados } = z
        .object({ acao: z.enum(["vender", "movimentar", "aprovar_ajuste", "buscar_pacientes"]) })
        .passthrough()
        .parse(entrada);
      const banco = obterBanco();
      if (acao === "vender") return json(await criarGestaoPacotes(banco).vender(ator, dados));
      if (acao === "movimentar")
        return json(await criarGestaoCreditosPacotes(banco).movimentar(ator, dados));
      if (acao === "aprovar_ajuste")
        return json(await criarAprovacaoAjustePacote(banco)(ator, dados));
      return json(await criarOpcoesCobrancas(banco).pacientes(ator, dados));
    } catch (e) {
      return erro(e);
    }
  },
};
