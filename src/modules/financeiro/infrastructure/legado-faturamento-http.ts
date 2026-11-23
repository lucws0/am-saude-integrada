import "server-only";
import { z } from "zod";
import { autenticarRequest } from "../../../shared/auth/http";
import { SessaoInvalida } from "../../../shared/auth/servico";
import { AcessoNegado } from "../../../shared/auth/policies/erros";
import { obterBanco } from "../../../shared/database/client";
import { ErroHttp, headersPrivados } from "../../../shared/auth/mutacao";
import {
  criarConsultaLegadoFaturamento,
  criarResumoLegadoFaturamento,
} from "../application/legado-faturamento";
import { autorizarPoliticaFaturamento } from "../application/politica-faturamento";
const json = (dados: unknown, status = 200) =>
  Response.json(dados, { status, headers: headersPrivados });
const consulta = z.discriminatedUnion("tipo", [
  z.strictObject({
    tipo: z.literal("itens"),
    pacienteId: z.uuid().optional(),
    depois: z.uuid().optional(),
  }),
  z.strictObject({ tipo: z.literal("resumo") }),
]);
export const legadoFaturamentoHttp = {
  async GET(req: Request) {
    try {
      const ator = await autenticarRequest(req),
        banco = obterBanco();
      // Identidade e perfil administrativo são conferidos antes dos parâmetros.
      await banco.$transaction((tx) => autorizarPoliticaFaturamento(tx, ator));
      const q: Record<string, string> = Object.create(null);
      for (const [k, v] of new URL(req.url).searchParams) {
        if (Object.hasOwn(q, k)) throw new ErroHttp(400, "Parâmetro repetido.");
        q[k] = v;
      }
      const d = consulta.parse(q);
      if (d.tipo === "itens")
        return json(
          await criarConsultaLegadoFaturamento(banco)(ator, {
            pacienteId: d.pacienteId,
            depois: d.depois,
          }),
        );
      return json(await criarResumoLegadoFaturamento(banco)(ator));
    } catch (e) {
      if (e instanceof SessaoInvalida) return json({ erro: "Sessão inválida ou expirada." }, 401);
      if (e instanceof AcessoNegado) return json({ erro: e.message }, 403);
      if (e instanceof ErroHttp) return json({ erro: e.message }, e.status);
      if (e instanceof z.ZodError)
        return json({ erro: "Confira o tipo de consulta, paciente e página do diagnóstico." }, 400);
      return json(
        { erro: "Diagnóstico financeiro temporariamente indisponível. Tente novamente." },
        503,
      );
    }
  },
};
