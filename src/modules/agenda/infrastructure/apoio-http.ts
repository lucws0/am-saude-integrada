import "server-only";
import { z } from "zod";
import { obterBanco } from "../../../shared/database/client";
import { autenticarRequest } from "../../../shared/auth/http";
import { SessaoInvalida } from "../../../shared/auth/servico";
import { AcessoNegado } from "../../../shared/auth/policies/erros";
import { ErroHttp, headersPrivados, lerMutacao } from "../../../shared/auth/mutacao";
import { ErroAgenda } from "../domain/configuracao";
import { criarGestaoBloqueios } from "../application/bloqueios";
import { criarGestaoEspera } from "../application/espera";
import { criarHistoricoApoio } from "../application/historico-apoio";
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
          "Confira os campos e limites informados.",
      },
      400,
    );
  return json(
    { erro: "Agenda temporariamente indisponível. Preserve seus campos e tente novamente." },
    503,
  );
}
export async function consultarApoio(req: Request) {
  try {
    const ator = await autenticarRequest(req);
    const u = new URL(req.url);
    const mapa: Record<string, string> = {};
    for (const [k, v] of u.searchParams) {
      if (k in mapa) throw new ErroHttp(400, "Parâmetro repetido.");
      mapa[k] = v;
    }
    const schema = z.discriminatedUnion("tipo", [
      z.strictObject({
        tipo: z.literal("bloqueios"),
        inicio: z.string(),
        fim: z.string(),
        depois: z.uuid().optional(),
        profissionalId: z.uuid().optional(),
        salaId: z.uuid().optional(),
      }),
      z.strictObject({
        tipo: z.literal("espera"),
        status: z.string().optional(),
        depois: z.uuid().optional(),
      }),
      z.strictObject({ tipo: z.literal("profissionais"), depois: z.uuid().optional() }),
      z.strictObject({
        tipo: z.literal("historico"),
        recurso: z.enum(["bloqueio", "espera"]),
        id: z.uuid(),
        antesVersao: z.coerce.number().int().positive().optional(),
      }),
    ]);
    const { tipo, ...d } = schema.parse(mapa);
    const banco = obterBanco();
    if (tipo === "bloqueios") return json(await criarGestaoBloqueios(banco).listar(ator, d));
    if (tipo === "espera") return json(await criarGestaoEspera(banco).listar(ator, d));
    if (tipo === "profissionais")
      return json(
        await criarGestaoBloqueios(banco).profissionais(ator, "depois" in d ? d.depois : undefined),
      );
    return json(await criarHistoricoApoio(banco)(ator, d));
  } catch (e) {
    return erro(e);
  }
}
export async function executarApoio(req: Request) {
  try {
    const ator = await autenticarRequest(req);
    const d = z
      .strictObject({
        acao: z.enum([
          "criar_bloqueio",
          "liberar_bloqueio",
          "criar_espera",
          "alterar_espera",
          "converter_espera",
        ]),
        dados: z.unknown(),
      })
      .parse(await lerMutacao(req));
    const banco = obterBanco();
    const resultado =
      d.acao === "criar_bloqueio"
        ? await criarGestaoBloqueios(banco).criar(ator, d.dados)
        : d.acao === "liberar_bloqueio"
          ? await criarGestaoBloqueios(banco).liberar(ator, d.dados)
          : d.acao === "criar_espera"
            ? await criarGestaoEspera(banco).criar(ator, d.dados)
            : d.acao === "alterar_espera"
              ? await criarGestaoEspera(banco).alterar(ator, d.dados)
              : await criarGestaoEspera(banco).converter(ator, d.dados);
    return json(resultado, d.acao.startsWith("criar") ? 201 : 200);
  } catch (e) {
    return erro(e);
  }
}
