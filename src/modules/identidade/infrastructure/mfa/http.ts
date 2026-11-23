import "server-only";
import { z } from "zod";
import { NextRequest } from "next/server";
import { getToken } from "next-auth/jwt";
import { autenticarRequest } from "../../../../shared/auth/http";
import { configuracaoAuth } from "../../../../shared/auth/configuracao";
import { ErroHttp, headersPrivados, lerMutacao } from "../../../../shared/auth/mutacao";
import { SessaoInvalida, origemTentativa } from "../../../../shared/auth/servico";
import { consumirLimites } from "../../../../shared/auth/limites";
import { obterBanco } from "../../../../shared/database/client";
import { criarIntegracaoMfaPrisma } from "../../application/mfa/integracao-prisma";
import { cadastroMfaLiberado, obterCofreMfa } from "./configuracao";

const responder = (dados: unknown, status = 200) =>
  Response.json(dados, {
    status,
    headers: { ...headersPrivados, Pragma: "no-cache", "X-Content-Type-Options": "nosniff" },
  });
const cadastro = z.strictObject({ usuarioEsperadoId: z.uuid(), senha: z.string().min(1).max(128) });
const confirmacao = z.strictObject({
  usuarioEsperadoId: z.uuid(),
  comprovante: z.string().regex(/^[a-f0-9]{64}$/),
  codigo: z.string().max(128),
});
async function executar(request: Request, confirmar: boolean) {
  try {
    const identidade = await autenticarRequest(request);
    const dados = await lerMutacao(request);
    if (!cadastroMfaLiberado())
      return responder({ erro: "Cadastro MFA ainda não disponível." }, 503);
    const config = configuracaoAuth();
    const token = await getToken({
      req: new NextRequest(request.url, {
        headers: { cookie: request.headers.get("cookie") ?? "" },
      }),
      secret: config.secret,
      secureCookie: config.secure,
      cookieName: config.cookies.sessionToken.name,
    });
    if (token?.sub !== identidade.id || !z.uuid().safeParse(token?.sid).success)
      throw new SessaoInvalida();
    const entrada = (confirmar ? confirmacao : cadastro).parse(dados);
    if (entrada.usuarioEsperadoId !== identidade.id)
      return responder({ erro: "A conta mudou. Reabra a página de segurança." }, 409);
    const cofre = obterCofreMfa();
    const banco = obterBanco();
    const origem = origemTentativa(Object.fromEntries(request.headers));
    if (
      !(await consumirLimites(
        banco,
        config.secret,
        [
          { chave: `mfa-http:origem:${origem}`, maximo: 100 },
          { chave: `mfa-http:conta:${identidade.id}`, maximo: 20 },
        ],
        new Date(),
      ))
    )
      return responder({ erro: "Limite de tentativas atingido. Aguarde quinze minutos." }, 429);
    const mfa = criarIntegracaoMfaPrisma(banco, cofre, config.secret, async () => {
      throw new Error("Cadastro não emite sessão");
    });
    let resultado;
    if (confirmar) {
      const entrada = confirmacao.parse(dados);
      resultado = await mfa.confirmarCadastro(
        {
          usuarioId: identidade.id,
          clinicaId: identidade.clinicaId,
          comprovante: entrada.comprovante,
        },
        entrada.codigo,
      );
    } else {
      const entrada = cadastro.parse(dados);
      const usuario = await banco.usuario.findUnique({
        where: { id: identidade.id },
        select: { email: true, clinicaId: true },
      });
      if (!usuario || usuario.clinicaId !== identidade.clinicaId) throw new SessaoInvalida();
      const prova = await mfa.registrarProvaSenha(
        { email: usuario.email, senha: entrada.senha },
        origem,
        { finalidade: "reauth", sessaoId: token!.sid as string },
      );
      if (!prova || prova.usuarioId !== identidade.id || prova.clinicaId !== identidade.clinicaId)
        return responder({ erro: "Não foi possível autorizar o cadastro." }, 400);
      const pendente = await mfa.iniciarCadastro({
        usuarioId: identidade.id,
        clinicaId: identidade.clinicaId,
        comprovante: prova.comprovante,
      });
      resultado = pendente
        ? { ...pendente, comprovante: prova.comprovante, expiraEm: prova.expiraEm }
        : null;
    }
    return resultado
      ? responder(resultado)
      : responder({ erro: "Cadastro recusado. Confira os dados ou inicie novamente." }, 400);
  } catch (erro) {
    if (erro instanceof SessaoInvalida)
      return responder({ erro: "Sessão inválida ou expirada." }, 401);
    if (erro instanceof ErroHttp) return responder({ erro: erro.message }, erro.status);
    if (erro instanceof z.ZodError)
      return responder({ erro: "Confira os campos. Dados inesperados não são aceitos." }, 400);
    return responder(
      {
        erro: "Operação indisponível. Se a confirmação foi enviada, o MFA pode ter sido ativado; os códigos não podem ser consultados novamente.",
      },
      503,
    );
  }
}
export const iniciarCadastroHttp = (request: Request) => executar(request, false);
export const confirmarCadastroHttp = (request: Request) => executar(request, true);
