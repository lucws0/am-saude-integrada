import "server-only";
import { z } from "zod";
import { after } from "next/server";
import { obterBanco } from "../../../shared/database/client";
import { autenticarRequest } from "../../../shared/auth/http";
import { SessaoInvalida, origemTentativa } from "../../../shared/auth/servico";
import { configuracaoAuth } from "../../../shared/auth/configuracao";
import { ErroHttp, headersPrivados, lerMutacao } from "../../../shared/auth/mutacao";
import { criarTransporteAcesso } from "../../../shared/email/transporte";
import { criarGestaoUsuarios, exigirAdmin } from "../application/usuarios";
import { AcessoNegado, ConflitoUsuario, TokenInvalido, recuperarSchema } from "../domain/usuarios";

function servico() {
  const config = configuracaoAuth();
  return criarGestaoUsuarios(obterBanco(), {
    secret: config.secret,
    origem: config.origem,
    transporte: criarTransporteAcesso(),
  });
}
function json(dados: unknown, status = 200) {
  return Response.json(dados, { status, headers: headersPrivados });
}
function erroHttp(erro: unknown) {
  if (erro instanceof SessaoInvalida) return json({ erro: "Sessão inválida ou expirada." }, 401);
  if (erro instanceof AcessoNegado) return json({ erro: erro.message }, 403);
  if (erro instanceof ConflitoUsuario) return json({ erro: erro.message }, 409);
  if (erro instanceof TokenInvalido) return json({ erro: erro.message }, 400);
  if (erro instanceof ErroHttp) return json({ erro: erro.message }, erro.status);
  if (erro instanceof z.ZodError)
    return json({ erro: "Confira os campos enviados. Dados inesperados não são aceitos." }, 400);
  return json({ erro: "Operação temporariamente indisponível. Tente novamente." }, 503);
}
async function administrador(request: Request) {
  const ator = await autenticarRequest(request);
  await obterBanco().$transaction((tx) => exigirAdmin(tx, ator));
  return ator;
}
export async function listarUsuarios(request: Request) {
  try {
    const ator = await administrador(request);
    return json(
      await servico().listar(ator, new URL(request.url).searchParams.get("depois") ?? undefined),
    );
  } catch (erro) {
    return erroHttp(erro);
  }
}
export async function convidarUsuario(request: Request) {
  try {
    const ator = await administrador(request);
    const dados = await lerMutacao(request);
    return json({ usuario: await servico().convidar(ator, dados) }, 201);
  } catch (erro) {
    return erroHttp(erro);
  }
}
type Contexto = { params: Promise<{ id: string }> };
export async function alterarUsuario(request: Request, contexto: Contexto) {
  try {
    const ator = await administrador(request);
    const dados = await lerMutacao(request);
    return json({ usuario: await servico().alterar(ator, (await contexto.params).id, dados) });
  } catch (erro) {
    return erroHttp(erro);
  }
}
export async function reenviarConvite(request: Request, contexto: Contexto) {
  try {
    const ator = await administrador(request);
    const dados = await lerMutacao(request);
    z.strictObject({}).parse(dados);
    const usuario = await servico().reenviarConvite(ator, (await contexto.params).id);
    return json({ usuario, mensagem: "Novo convite solicitado." });
  } catch (erro) {
    return erroHttp(erro);
  }
}
export async function recuperarAcesso(request: Request) {
  let dados: unknown;
  try {
    dados = await lerMutacao(request);
    recuperarSchema.parse(dados);
  } catch (erro) {
    return erroHttp(erro);
  }
  const origem = origemTentativa(Object.fromEntries(request.headers));
  // A resposta pública não espera consulta da conta nem latência do provedor SMTP.
  after(async () => {
    try {
      await servico().recuperar(dados, origem);
    } catch {
      console.error("RECUPERACAO_DE_ACESSO_INDISPONIVEL");
    }
  });
  // Mesma resposta para conta ausente/inativa, limite e falha de entrega, sem revelar existência.
  return json(
    {
      mensagem:
        "Se houver uma conta ativa para esse e-mail, você receberá instruções para definir uma nova senha.",
    },
    202,
  );
}
export async function definirSenha(request: Request) {
  try {
    const origem = origemTentativa(Object.fromEntries(request.headers));
    const dados = await lerMutacao(request);
    await servico().definirSenha(dados, origem);
    return json({ mensagem: "Senha definida. Entre com sua nova senha." });
  } catch (erro) {
    return erroHttp(erro);
  }
}

export async function consultarUsuario(request: Request, contexto: Contexto) {
  try {
    const ator = await administrador(request);
    const usuario = await servico().consultar(ator, (await contexto.params).id);
    return usuario ? json({ usuario }) : json({ erro: "Usuário não encontrado." }, 404);
  } catch (erro) {
    return erroHttp(erro);
  }
}
export async function exportarUsuarios(request: Request) {
  try {
    const ator = await administrador(request);
    return new Response(await servico().exportar(ator), {
      headers: {
        ...headersPrivados,
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": 'attachment; filename="usuarios.csv"',
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (erro) {
    return erroHttp(erro);
  }
}
