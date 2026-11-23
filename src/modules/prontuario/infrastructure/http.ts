import "server-only";
import { z } from "zod";
import { autenticarRequest } from "../../../shared/auth/http";
import { SessaoInvalida } from "../../../shared/auth/servico";
import { AcessoNegado } from "../../../shared/auth/policies/erros";
import { ErroHttp, headersPrivados, lerMutacao } from "../../../shared/auth/mutacao";
import { obterBanco } from "../../../shared/database/client";
import { criarGestaoProntuarios } from "../application/prontuarios";
const json = (d: unknown, status = 200) => Response.json(d, { status, headers: headersPrivados });
function erro(e: unknown) {
  if (e instanceof SessaoInvalida) return json({ erro: "Sessão inválida ou expirada." }, 401);
  if (e instanceof AcessoNegado) return json({ erro: e.message }, 403);
  if (e instanceof ErroHttp) return json({ erro: e.message }, e.status);
  if (e instanceof z.ZodError) return json({ erro: "Confira os campos informados." }, 400);
  return json({ erro: "Prontuário temporariamente indisponível. Tente novamente." }, 503);
}
export async function consultarProntuario(req: Request) {
  try {
    const ator = await autenticarRequest(req),
      params = new URL(req.url).searchParams;
    const mapa: Record<string, string> = Object.create(null);
    for (const [k, v] of params) {
      if (Object.hasOwn(mapa, k)) throw new ErroHttp(400, "Parâmetro repetido.");
      mapa[k] = v;
    }
    const d = z
      .discriminatedUnion("tipo", [
        z.strictObject({
          tipo: z.literal("pacientes"),
          especialidade: z.enum(["psicologia", "fisioterapia"]),
          depois: z.uuid().optional(),
        }),
        z.strictObject({
          tipo: z.literal("prontuarios"),
          pacienteId: z.uuid(),
          especialidade: z.enum(["psicologia", "fisioterapia"]),
          depois: z.uuid().optional(),
        }),
        z.strictObject({
          tipo: z.literal("timeline"),
          prontuarioId: z.uuid(),
          depois: z.uuid().optional(),
        }),
      ])
      .parse(mapa);
    const { tipo, ...dados } = d,
      gestao = criarGestaoProntuarios(obterBanco());
    if (tipo === "pacientes") return json(await gestao.pacientes(ator, dados));
    return json(
      tipo === "timeline" ? await gestao.timeline(ator, dados) : await gestao.listar(ator, dados),
    );
  } catch (e) {
    return erro(e);
  }
}
export async function abrirProntuario(req: Request) {
  try {
    const ator = await autenticarRequest(req),
      dados = await lerMutacao(req);
    return json(await criarGestaoProntuarios(obterBanco()).abrir(ator, dados));
  } catch (e) {
    return erro(e);
  }
}
