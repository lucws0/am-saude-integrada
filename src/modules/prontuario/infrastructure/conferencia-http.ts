import "server-only";
import { z } from "zod";
import { autenticarRequest } from "@/shared/auth/http";
import { SessaoInvalida } from "@/shared/auth/servico";
import { AcessoNegado } from "@/shared/auth/policies/erros";
import { ErroHttp, headersPrivados, lerMutacaoClinica } from "@/shared/auth/mutacao";
import { obterBanco } from "@/shared/database/client";
import { carregarChaveiro } from "@/shared/crypto/campos";
import { criarStoragePrivado } from "@/shared/storage/provedor";
import {
  criarConferenciaDocumentos,
  ConflitoConferencia,
} from "../application/documentos/conferencia";
import { TextoPdfIncompativel } from "../application/documentos/pdf";
const servico = () =>
  criarConferenciaDocumentos(obterBanco(), carregarChaveiro, () => criarStoragePrivado());
const json = (dados: unknown, status = 200) =>
  Response.json(dados, { status, headers: headersPrivados });
export function erroDocumento(e: unknown) {
  if (e instanceof SessaoInvalida) return json({ erro: "Sessão inválida ou expirada." }, 401);
  if (e instanceof AcessoNegado) return json({ erro: e.message }, 403);
  if (e instanceof ErroHttp) return json({ erro: e.message }, e.status);
  if (e instanceof ConflitoConferencia) return json({ erro: e.message }, 409);
  if (e instanceof TextoPdfIncompativel) return json({ erro: e.message }, 400);
  if (e instanceof z.ZodError) return json({ erro: "Confira os campos da conferência." }, 400);
  return json(
    {
      erro: "Conferência temporariamente indisponível. Consulte a prévia antes de tentar novamente.",
    },
    503,
  );
}
export const conferenciaHttp = {
  async POST(req: Request) {
    try {
      const ator = await autenticarRequest(req),
        entrada = await lerMutacaoClinica(req);
      const d = z
        .object({ acao: z.enum(["criar", "confirmar"]) })
        .passthrough()
        .parse(entrada);
      const { acao, ...dados } = d;
      return json(await servico()[acao](ator, dados));
    } catch (e) {
      return erroDocumento(e);
    }
  },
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
            recurso: z.enum(["registroPsicologico", "fisioterapia"]),
            registroId: z.uuid(),
            depois: z.uuid().optional(),
          }),
          z.strictObject({
            tipo: z.literal("identificacao"),
            recurso: z.enum(["registroPsicologico", "fisioterapia"]),
            registroId: z.uuid(),
          }),
          z.strictObject({ tipo: z.enum(["pdf", "metadados", "conteudo"]), id: z.uuid() }),
        ])
        .parse(q);
      if (d.tipo === "lista") {
        const { tipo, ...dados } = d;
        void tipo;
        return json(await servico().listar(ator, dados));
      }
      if (d.tipo === "identificacao") {
        const { tipo, ...dados } = d;
        void tipo;
        return json(await servico().identificar(ator, dados));
      }
      if (d.tipo === "conteudo") return json(await servico().ler(ator, d.id));
      if (d.tipo === "metadados") return json(await servico().consultar(ator, d.id));
      const pdf = await servico().baixar(ator, d.id);
      return new Response(new Uint8Array(pdf), {
        headers: {
          ...headersPrivados,
          "Content-Type": "application/pdf",
          "Content-Disposition": 'attachment; filename="previa-conferencia-nao-emitida.pdf"',
          "X-Content-Type-Options": "nosniff",
          "Content-Security-Policy": "sandbox; default-src 'none'",
        },
      });
    } catch (e) {
      return erroDocumento(e);
    }
  },
};
