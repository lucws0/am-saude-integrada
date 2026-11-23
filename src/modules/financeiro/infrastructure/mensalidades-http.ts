import "server-only";
import { z } from "zod";
import { autenticarRequest } from "../../../shared/auth/http";
import { SessaoInvalida } from "../../../shared/auth/servico";
import { AcessoNegado } from "../../../shared/auth/policies/erros";
import { ErroHttp, headersPrivados, lerMutacao } from "../../../shared/auth/mutacao";
import { obterBanco } from "../../../shared/database/client";
import { criarGestaoMensalidades } from "../application/mensalidades/contratos";
import { criarConsultaMensalidades } from "../application/mensalidades/consultas";
import { criarOpcoesCobrancas } from "../application/opcoes-cobrancas";
import { ConflitoMensalidade } from "../domain/mensalidades/contrato";
import { sqlStateFinanceiro } from "./erros-postgres";
const json = (d: unknown, status = 200) => Response.json(d, { status, headers: headersPrivados });
function erro(e: unknown) {
  if (e instanceof SessaoInvalida) return json({ erro: "Sessão inválida ou expirada." }, 401);
  if (e instanceof AcessoNegado) return json({ erro: e.message }, 403);
  if (e instanceof ErroHttp) return json({ erro: e.message }, e.status);
  if (e instanceof ConflitoMensalidade)
    return json({ erro: e.message, codigo: "MENSALIDADE_CONFLITO" }, 409);
  if (e instanceof z.ZodError)
    return json(
      { erro: "Confira paciente, pagador, atendimento, valor, datas e solicitação." },
      400,
    );
  if (["23505", "40001", "40P01"].includes(sqlStateFinanceiro(e) ?? ""))
    return json(
      {
        erro: "Operação concorrente ou solicitação já utilizada. Consulte o contrato antes de reenviar.",
        codigo: "CONCORRENCIA",
      },
      409,
    );
  return json(
    {
      erro: "Mensalidades temporariamente indisponíveis. Preserve os dados e reenvie a mesma solicitação para evitar duplicidade.",
    },
    503,
  );
}
export const mensalidadesHttp = {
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
          z.strictObject({
            tipo: z.literal("detalhe"),
            id: z.uuid(),
            competencia: z.string().optional(),
          }),
          z.strictObject({ tipo: z.literal("cobertura"), sessaoId: z.uuid() }),
          z.strictObject({
            tipo: z.literal("responsaveis"),
            pacienteId: z.uuid(),
            depois: z.uuid().optional(),
          }),
        ])
        .parse(q);
      const banco = obterBanco();
      if (d.tipo === "detalhe")
        return json(
          await criarConsultaMensalidades(banco).obter(ator, {
            id: d.id,
            competencia: d.competencia,
          }),
        );
      if (d.tipo === "cobertura")
        return json(await criarGestaoMensalidades(banco).cobertura(ator, { sessaoId: d.sessaoId }));
      if (d.tipo === "responsaveis")
        return json(
          await criarOpcoesCobrancas(banco).responsaveis(ator, {
            pacienteId: d.pacienteId,
            depois: d.depois,
          }),
        );
      return json(
        await criarConsultaMensalidades(banco).listar(ator, {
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
      const { acao, ...d } = z
        .object({ acao: z.enum(["criar", "encerrar", "buscar_pacientes"]) })
        .passthrough()
        .parse(entrada);
      const banco = obterBanco();
      if (acao === "criar") return json(await criarGestaoMensalidades(banco).criar(ator, d));
      if (acao === "encerrar") return json(await criarGestaoMensalidades(banco).encerrar(ator, d));
      return json(await criarOpcoesCobrancas(banco).pacientes(ator, d));
    } catch (e) {
      return erro(e);
    }
  },
};
