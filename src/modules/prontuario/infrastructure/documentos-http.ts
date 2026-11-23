import "server-only";
import { z } from "zod";
import { autenticarRequest } from "@/shared/auth/http";
import { SessaoInvalida } from "@/shared/auth/servico";
import { AcessoNegado } from "@/shared/auth/policies/erros";
import { ErroHttp, headersPrivados, lerMutacaoClinica } from "@/shared/auth/mutacao";
import { obterBanco } from "@/shared/database/client";
import { criarPreviaDocumentos } from "@/modules/prontuario/application/documentos/previa";
import { TextoPdfIncompativel } from "@/modules/prontuario/application/documentos/pdf";
export async function previaDocumentoHttp(req: Request) {
  try {
    const ator = await autenticarRequest(req);
    const entrada = await lerMutacaoClinica(req);
    const bytes = await criarPreviaDocumentos(obterBanco())(ator, entrada);
    return new Response(new Uint8Array(bytes), {
      headers: {
        ...headersPrivados,
        "Content-Type": "application/pdf",
        "Content-Disposition": 'attachment; filename="previa-nao-emitida.pdf"',
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "sandbox; default-src 'none'",
      },
    });
  } catch (e) {
    let status = 503,
      mensagem = "Prévia temporariamente indisponível. Tente novamente.";
    if (e instanceof SessaoInvalida) {
      status = 401;
      mensagem = "Sessão inválida ou expirada.";
    } else if (e instanceof AcessoNegado) {
      status = 403;
      mensagem = e.message;
    } else if (e instanceof ErroHttp) {
      status = e.status;
      mensagem = e.message;
    } else if (e instanceof TextoPdfIncompativel) {
      status = 400;
      mensagem = e.message;
    } else if (e instanceof z.ZodError) {
      status = 400;
      mensagem = "Confira os campos do documento.";
    }
    return Response.json({ erro: mensagem }, { status, headers: headersPrivados });
  }
}
