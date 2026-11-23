import "server-only";
import { podeAcessarRecibos } from "../domain/recibos/acesso";
import { ModeloReciboNaoSuportado } from "../domain/recibos/liberacao";
import { z } from "zod";
import { NextRequest } from "next/server";
import { configuracaoAuth } from "../../../shared/auth/configuracao";
import { csrfValido } from "../../../shared/auth/csrf";
import { autenticarRequest } from "../../../shared/auth/http";
import { SessaoInvalida } from "../../../shared/auth/servico";
import { AcessoNegado } from "../../../shared/auth/policies/erros";
import { autorizar, carregarSujeito } from "../../../shared/auth/policies/servidor";
import { ErroHttp, headersPrivados } from "../../../shared/auth/mutacao";
import { obterBanco } from "../../../shared/database/client";
import { criarGestaoDocumentosRecibos } from "../application/recibos/documentos";
import {
  ConflitoDocumentoRecibo,
  declararDocumentoReciboSchema,
} from "../domain/recibos/documentos";
import { referenciaReciboSchema } from "../domain/recibos/modelo";
import { TextoReciboPdfNaoSuportado } from "../application/recibos/pdf";

const id = z.uuid().transform((v) => v.toLowerCase());
const consulta = z.union([
  z.strictObject({ reciboId: id, expectedUserId: id }),
  z.strictObject({ referencia: referenciaReciboSchema, expectedUserId: id }),
]);
const conta = z.strictObject({ expectedUserId: id });
const json = (dados: unknown, status = 200) =>
  Response.json(dados, { status, headers: headersPrivados });

async function preparar(req: Request, escrita = false) {
  const ator = await autenticarRequest(req);
  const banco = obterBanco();
  await banco.$transaction(async (tx) => {
    await autorizar(tx, ator, "financeiro", "ler");
    const { perfis } = await carregarSujeito(tx, ator);
    if (!podeAcessarRecibos(perfis, escrita ? "declarar" : "ler")) throw new AcessoNegado();
  });
  return { ator, banco };
}
function parametros(req: Request) {
  const valores: Record<string, string> = Object.create(null);
  for (const [chave, valor] of new URL(req.url).searchParams) {
    if (Object.hasOwn(valores, chave)) throw new ErroHttp(400, "Dados inválidos.");
    valores[chave] = valor;
  }
  return valores;
}
function conferirConta(esperado: string, atual: string) {
  if (esperado !== atual) throw new AcessoNegado();
}
/** Envelope máximo comporta 20 alocações com até 1000 UUIDs cada. */
async function lerDeclaracao(req: Request): Promise<unknown> {
  const config = configuracaoAuth();
  const pedido = new NextRequest(req.url, { headers: req.headers });
  if (
    pedido.headers.get("origin") !== config.origem ||
    !csrfValido(
      pedido.cookies.get(config.cookies.csrfToken.name)?.value,
      pedido.headers.get("x-csrf-token"),
      config.secret,
    )
  )
    throw new ErroHttp(403, "Requisição inválida.");
  if (pedido.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json")
    throw new ErroHttp(415, "Formato inválido.");
  const partes: Uint8Array[] = [];
  const leitor = req.body?.getReader();
  let tamanho = 0;
  if (leitor)
    for (;;) {
      const { value, done } = await leitor.read();
      if (done) break;
      tamanho += value.byteLength;
      if (tamanho > 1048576) {
        void leitor.cancel();
        throw new ErroHttp(413, "Limite excedido.");
      }
      partes.push(value);
    }
  try {
    return JSON.parse(Buffer.concat(partes).toString("utf8"));
  } catch {
    throw new ErroHttp(400, "Dados inválidos.");
  }
}
function erro(e: unknown) {
  if (e instanceof ModeloReciboNaoSuportado)
    return json(
      { erro: "Versão técnica do modelo de recibo não suportada. O original foi preservado." },
      409,
    );
  if (e instanceof ConflitoDocumentoRecibo)
    return json(
      {
        erro: "Não foi possível concluir o documento. Confira novamente a referência e suas fontes.",
        codigo: e.codigo,
      },
      409,
    );
  if (e instanceof SessaoInvalida) return json({ erro: "Sessão inválida ou expirada." }, 401);
  if (e instanceof AcessoNegado) return json({ erro: "Acesso negado." }, 403);
  if (e instanceof ErroHttp) {
    const mensagens: Record<number, string> = {
      400: "Dados inválidos.",
      403: "Requisição inválida. Atualize a página e tente novamente.",
      413: "Dados excedem o tamanho permitido.",
      415: "Envie dados no formato JSON.",
    };
    if (mensagens[e.status]) return json({ erro: mensagens[e.status] }, e.status);
  }
  if (e instanceof z.ZodError || e instanceof TextoReciboPdfNaoSuportado)
    return json({ erro: "Confira os dados e as fontes documentais do recibo." }, 400);
  return json({ erro: "Operação de recibo temporariamente indisponível." }, 503);
}

export const recibosHttp = {
  async GET(req: Request) {
    try {
      const { ator, banco } = await preparar(req);
      const { expectedUserId, ...pedido } = consulta.parse(parametros(req));
      conferirConta(expectedUserId, ator.id);
      return json(await criarGestaoDocumentosRecibos(banco).conferir(ator, pedido));
    } catch (e) {
      return erro(e);
    }
  },
  async POST(req: Request) {
    try {
      const { ator, banco } = await preparar(req, true);
      if (new URL(req.url).search) throw new ErroHttp(400, "Dados inválidos.");
      const { expectedUserId, ...entrada } = z
        .object({ expectedUserId: id })
        .passthrough()
        .parse(await lerDeclaracao(req));
      conferirConta(expectedUserId, ator.id);
      return json(
        await criarGestaoDocumentosRecibos(banco).declarar(
          ator,
          declararDocumentoReciboSchema.parse(entrada),
        ),
      );
    } catch (e) {
      return erro(e);
    }
  },
  async PDF(req: Request, contexto: { params: Promise<{ reciboId: string }> }) {
    try {
      const { ator, banco } = await preparar(req);
      const { expectedUserId } = conta.parse(parametros(req));
      conferirConta(expectedUserId, ator.id);
      const { reciboId } = z.strictObject({ reciboId: id }).parse(await contexto.params);
      const documento = await criarGestaoDocumentosRecibos(banco).baixar(ator, { reciboId });
      return new Response(new Uint8Array(documento.bytes), {
        headers: {
          ...headersPrivados,
          "Content-Type": "application/pdf",
          "Content-Disposition": `attachment; filename="recibo-${reciboId}.pdf"`,
          "X-Content-Type-Options": "nosniff",
          "Content-Security-Policy": "sandbox; default-src 'none'",
        },
      });
    } catch (e) {
      return erro(e);
    }
  },
};
