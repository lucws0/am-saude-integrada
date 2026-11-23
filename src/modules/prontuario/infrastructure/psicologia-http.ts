import "server-only";
import { z } from "zod";
import { autenticarRequest } from "../../../shared/auth/http";
import { SessaoInvalida } from "../../../shared/auth/servico";
import { AcessoNegado } from "../../../shared/auth/policies/erros";
import { ErroHttp, headersPrivados, lerMutacaoClinica } from "../../../shared/auth/mutacao";
import { obterBanco } from "../../../shared/database/client";
import { carregarChaveiro } from "../../../shared/crypto/campos";
import { criarGestaoPsicologia } from "../application/psicologia";
import { ConflitoPsicologia } from "../domain/psicologia/contratos";
const json = (d: unknown, status = 200) => Response.json(d, { status, headers: headersPrivados });
function erro(e: unknown) {
  if (e instanceof SessaoInvalida) return json({ erro: "Sessão inválida ou expirada." }, 401);
  if (e instanceof AcessoNegado) return json({ erro: e.message }, 403);
  if (e instanceof ErroHttp) return json({ erro: e.message }, e.status);
  if (e instanceof ConflitoPsicologia) return json({ erro: e.message, codigo: e.codigo }, 409);
  if (e instanceof z.ZodError)
    return json(
      {
        erro: "Confira os campos do registro clínico.",
        campos: Object.fromEntries(
          e.issues
            .filter((i) => i.path.length)
            .map((i) => [i.path.filter((k) => k !== "conteudo").join("."), i.message]),
        ),
      },
      400,
    );
  return json(
    { erro: "Registro temporariamente indisponível. Preserve seus campos e tente novamente." },
    503,
  );
}
function endpoints(privado: boolean) {
  return {
    GET: async (req: Request) => {
      try {
        const ator = await autenticarRequest(req),
          q: Record<string, string> = Object.create(null);
        for (const [k, v] of new URL(req.url).searchParams) {
          if (Object.hasOwn(q, k)) throw new ErroHttp(400, "Parâmetro repetido.");
          q[k] = v;
        }
        const d = z
          .discriminatedUnion("tipo", [
            z.strictObject({ tipo: z.literal("registro"), id: z.uuid() }),
            privado
              ? z.strictObject({
                  tipo: z.literal("lista"),
                  registroPsicologicoId: z.uuid(),
                  depois: z.uuid().optional(),
                })
              : z.strictObject({
                  tipo: z.literal("lista"),
                  prontuarioId: z.uuid(),
                  depois: z.uuid().optional(),
                }),
          ])
          .parse(q);
        const g = criarGestaoPsicologia(obterBanco(), carregarChaveiro)[
          privado ? "notas" : "registros"
        ];
        if (d.tipo === "registro") return json(await g.ler(ator, d.id));
        const { tipo, ...dados } = d;
        void tipo;
        return json(await g.listar(ator, dados));
      } catch (e) {
        return erro(e);
      }
    },
    POST: async (req: Request) => {
      try {
        const ator = await autenticarRequest(req),
          d = await lerMutacaoClinica(req);
        return json(
          await criarGestaoPsicologia(obterBanco(), carregarChaveiro)[
            privado ? "notas" : "registros"
          ].executar(ator, d),
        );
      } catch (e) {
        return erro(e);
      }
    },
  };
}
export const psicologiaHttp = endpoints(false);
export const notasPrivadasHttp = endpoints(true);
