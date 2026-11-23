import "server-only";
import { z } from "zod";
import { autenticarRequest } from "../../../shared/auth/http";
import { SessaoInvalida } from "../../../shared/auth/servico";
import { AcessoNegado } from "../../../shared/auth/policies/erros";
import { obterBanco } from "../../../shared/database/client";
import { ErroHttp, headersPrivados, lerMutacao } from "../../../shared/auth/mutacao";
import { exigirAdminPrivacidade } from "./acesso";
import { criarGestaoSolicitacoes } from "../application/solicitacoes";
import { descartarObjetos } from "../application/descarte-objetos";
import { criarStorageS3 } from "../../../shared/storage/s3";
import { ConflitoPrivacidade } from "../domain/solicitacoes";
const json = (valor: unknown, status = 200) =>
  Response.json(valor, { status, headers: headersPrivados });
const consulta = z.discriminatedUnion("tipo", [
  z.strictObject({ tipo: z.literal("lista"), usuarioEsperadoId: z.uuid() }),
  z.strictObject({ tipo: z.literal("detalhe"), id: z.uuid(), usuarioEsperadoId: z.uuid() }),
]);
function falha(e: unknown) {
  if (e instanceof SessaoInvalida) return json({ erro: "Sessão inválida ou expirada." }, 401);
  if (e instanceof AcessoNegado) return json({ erro: "Acesso negado." }, 403);
  if (e instanceof ErroHttp) return json({ erro: e.message }, e.status);
  if (e instanceof z.ZodError)
    return json({ erro: "Confira os campos, referências e confirmações." }, 400);
  if (e instanceof ConflitoPrivacidade) return json({ erro: e.message, codigo: e.codigo }, 409);
  return json(
    { erro: "Privacidade temporariamente indisponível. Preserve a chave do pedido para reenvio." },
    503,
  );
}
async function preparar(req: Request) {
  const ator = await autenticarRequest(req),
    banco = obterBanco();
  await banco.$transaction((tx) => exigirAdminPrivacidade(tx, ator));
  const revalidar = async () => {
    const atual = await autenticarRequest(req);
    if (atual.id !== ator.id || atual.clinicaId !== ator.clinicaId) throw new AcessoNegado();
  };
  return {
    ator,
    revalidar,
    gestao: criarGestaoSolicitacoes(
      banco,
      undefined,
      process.env,
      revalidar,
      async (tombstone) => descartarObjetos(tombstone, await criarStorageS3()),
    ),
  };
}
async function corpo(req: Request, usuarioId: string) {
  if (new URL(req.url).search) throw new ErroHttp(400, "A operação não aceita parâmetros na URL.");
  const { usuarioEsperadoId, ...pedido } = z
    .object({ usuarioEsperadoId: z.uuid() })
    .passthrough()
    .parse(await lerMutacao(req));
  if (usuarioEsperadoId.toLowerCase() !== usuarioId.toLowerCase()) throw new AcessoNegado();
  return pedido;
}
export const solicitacoesHttp = {
  async GET(req: Request) {
    try {
      const { ator, gestao, revalidar } = await preparar(req),
        valores: Record<string, string> = Object.create(null);
      for (const [k, v] of new URL(req.url).searchParams) {
        if (Object.hasOwn(valores, k)) throw new ErroHttp(400, "Parâmetro repetido.");
        valores[k] = v;
      }
      const d = consulta.parse(valores);
      if (d.usuarioEsperadoId.toLowerCase() !== ator.id.toLowerCase()) throw new AcessoNegado();
      const r =
        d.tipo === "lista" ? await gestao.listar(ator) : await gestao.consultar(ator, { id: d.id });
      await revalidar();
      return json(r);
    } catch (e) {
      return falha(e);
    }
  },
  async POST(req: Request) {
    try {
      const { ator, gestao } = await preparar(req);
      return json(await gestao.executar(ator, await corpo(req, ator.id)));
    } catch (e) {
      return falha(e);
    }
  },
};
export const exportacaoHttp = {
  // Downloads consomem a autorização: POST protegido evita consumo por navegação externa.
  async GET(req: Request) {
    try {
      await preparar(req);
      return new Response(null, { status: 405, headers: { ...headersPrivados, Allow: "POST" } });
    } catch (e) {
      return falha(e);
    }
  },
  async POST(req: Request) {
    try {
      const { ator, gestao } = await preparar(req),
        r = await gestao.baixar(ator, await corpo(req, ator.id));
      return new Response(r.texto, {
        headers: {
          ...headersPrivados,
          "Content-Type": "application/json; charset=utf-8",
          "Content-Disposition": `attachment; filename="${r.arquivo}"`,
          "X-Content-Type-Options": "nosniff",
        },
      });
    } catch (e) {
      return falha(e);
    }
  },
};
