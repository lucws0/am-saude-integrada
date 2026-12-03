import "server-only";
import { z } from "zod";
import { autenticarRequest } from "@/shared/auth/http";
import { ErroHttp, headersPrivados, lerMutacaoClinica } from "@/shared/auth/mutacao";
import { obterBanco } from "@/shared/database/client";
import { carregarChaveiro } from "@/shared/crypto/campos";
import { criarStoragePrivado } from "@/shared/storage/provedor";
import { criarEmissaoDocumentos, ModeloNaoValidado } from "../application/documentos/emissao";
import { erroDocumento } from "./conferencia-http";
const servico = () =>
  criarEmissaoDocumentos(obterBanco(), carregarChaveiro, () => criarStoragePrivado());
const json = (dados: unknown) => Response.json(dados, { headers: headersPrivados });
function erro(e: unknown) {
  return e instanceof ModeloNaoValidado
    ? Response.json({ erro: e.message }, { status: 409, headers: headersPrivados })
    : erroDocumento(e);
}
export const emissaoHttp = {
  async POST(req: Request) {
    try {
      const ator = await autenticarRequest(req),
        entrada = await lerMutacaoClinica(req),
        d = z
          .object({ acao: z.enum(["validar_modelo", "emitir"]) })
          .passthrough()
          .parse(entrada),
        { acao, ...dados } = d;
      return json(await servico()[acao === "emitir" ? "emitir" : "validarModelo"](ator, dados));
    } catch (e) {
      return erro(e);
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
          z.strictObject({ tipo: z.enum(["modelo", "por_previa"]), previaId: z.uuid() }),
          z.strictObject({ tipo: z.literal("pdf"), id: z.uuid() }),
        ])
        .parse(q);
      if (d.tipo !== "pdf")
        return json(
          await servico()[d.tipo === "modelo" ? "consultarModelo" : "consultar"](ator, d.previaId),
        );
      const pdf = await servico().baixar(ator, d.id);
      return new Response(new Uint8Array(pdf), {
        headers: {
          ...headersPrivados,
          "Content-Type": "application/pdf",
          "Content-Disposition": 'attachment; filename="documento-profissional.pdf"',
          "X-Content-Type-Options": "nosniff",
          "Content-Security-Policy": "sandbox; default-src 'none'",
        },
      });
    } catch (e) {
      return erro(e);
    }
  },
};
