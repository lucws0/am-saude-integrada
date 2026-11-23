import "server-only";
import NextAuth, { type NextAuthOptions } from "next-auth";
import CredentialsProvider from "next-auth/providers/credentials";
import { getToken } from "next-auth/jwt";
import { NextRequest } from "next/server";
import { obterBanco } from "../database/client";
import { configuracaoAuth } from "./configuracao";
import {
  criarServicoAuth,
  DURACAO_SESSAO_MS,
  origemTentativa,
  SessaoInvalida,
  type Identidade,
} from "./servico";

type Contexto = { params: Promise<{ nextauth: string[] }> };
const cabecalhosPrivados = { "Cache-Control": "private, no-store", Pragma: "no-cache" };
function indisponivel() {
  return Response.json(
    { erro: "Acesso temporariamente indisponível. Tente novamente." },
    { status: 503, headers: cabecalhosPrivados },
  );
}

async function tratar(request: NextRequest, contexto: Contexto) {
  try {
    const config = configuracaoAuth();
    if (request.method === "POST") {
      // Além do double-submit CSRF do NextAuth, exigir a origem canônica.
      if (request.headers.get("origin") !== config.origem)
        return Response.json(
          { erro: "Origem inválida." },
          { status: 403, headers: cabecalhosPrivados },
        );
      if (!request.headers.get("content-type")?.startsWith("application/x-www-form-urlencoded"))
        return new Response(null, { status: 415 });
      const leitor = request.body?.getReader();
      const partes: Uint8Array[] = [];
      let tamanho = 0;
      if (leitor) {
        for (;;) {
          const { value, done } = await leitor.read();
          if (done) break;
          tamanho += value.byteLength;
          if (tamanho > 8192) {
            void leitor.cancel();
            return new Response(null, { status: 413 });
          }
          partes.push(value);
        }
      }
      request = new NextRequest(request.url, {
        method: "POST",
        headers: request.headers,
        body: Buffer.concat(partes).toString("utf8"),
      });
    }
    let falhaInfra = false;
    let identidade: Identidade | undefined;
    let servico: ReturnType<typeof criarServicoAuth> | undefined;
    const usarServico = () => (servico ??= criarServicoAuth(obterBanco(), config.secret));
    const opcoes: NextAuthOptions = {
      secret: config.secret,
      useSecureCookies: config.secure,
      cookies: config.cookies,
      session: { strategy: "jwt", maxAge: DURACAO_SESSAO_MS / 1000 },
      pages: { signIn: "/login", error: "/login" },
      providers: [
        CredentialsProvider({
          name: "Credenciais da clínica",
          credentials: {
            email: { label: "E-mail", type: "email" },
            senha: { label: "Senha", type: "password" },
            codigoMfa: { label: "Segundo fator", type: "text" },
            tipoMfa: { label: "Tipo do segundo fator", type: "text" },
          },
          async authorize(credenciais, req) {
            try {
              return await usarServico().entrar(credenciais, origemTentativa(req.headers ?? {}));
            } catch {
              falhaInfra = true;
              return null;
            }
          },
        }),
      ],
      callbacks: {
        async jwt({ token, user }) {
          if (user) return { sub: user.id, sid: user.sessaoId };
          try {
            identidade = await usarServico().validar(token.sid, token.sub);
          } catch (erro) {
            if (!(erro instanceof SessaoInvalida)) falhaInfra = true;
            throw new SessaoInvalida();
          }
          return { sub: token.sub, sid: token.sid };
        },
        async session({ token }) {
          identidade ??= await usarServico().validar(token.sid, token.sub);
          return {
            user: { id: identidade.id, name: identidade.nome },
            expires: identidade.expiraEm.toISOString(),
          };
        },
        async redirect({ url }) {
          // Não seguir callbackUrl arbitrária, nem mesmo caminhos relativos com //.
          if (url === "/login" || url === `${config.origem}/login`) return `${config.origem}/login`;
          return `${config.origem}/acesso`;
        },
      },
      events: {
        async signOut(mensagem) {
          if ("token" in mensagem) {
            try {
              await usarServico().sair(mensagem.token?.sid);
            } catch {
              falhaInfra = true;
              throw new Error("Revogação indisponível");
            }
          }
        },
      },
      logger: {
        // Nunca enviar credenciais, JWT ou metadados de erro do driver aos logs.
        error(codigo) {
          if (codigo !== "JWT_SESSION_ERROR") console.error("Falha de autenticação:", codigo);
        },
        warn(codigo) {
          console.warn("Configuração de autenticação:", codigo);
        },
        debug() {},
      },
    };
    const resposta: Response = await NextAuth(request, contexto, opcoes);
    // NextAuth v4 absorve falhas do evento signOut: não devolver sucesso nem apagar cookie se não revogou.
    if (falhaInfra) return indisponivel();
    for (const [chave, valor] of Object.entries(cabecalhosPrivados))
      resposta.headers.set(chave, valor);
    return resposta;
  } catch {
    return indisponivel();
  }
}
export const authGET = tratar;
export const authPOST = tratar;

export async function autenticarRequest(request: Request) {
  const config = configuracaoAuth();
  const token = await getToken({
    req: new NextRequest(request.url, { headers: { cookie: request.headers.get("cookie") ?? "" } }),
    secret: config.secret,
    secureCookie: config.secure,
    cookieName: config.cookies.sessionToken.name,
  });
  if (!token) throw new SessaoInvalida();
  return criarServicoAuth(obterBanco(), config.secret).validar(token.sid, token.sub);
}
export async function responderSessao(request: Request) {
  try {
    const identidade = await autenticarRequest(request);
    return Response.json(
      {
        usuario: { id: identidade.id, nome: identidade.nome },
        expiraEm: identidade.expiraEm.toISOString(),
      },
      { headers: cabecalhosPrivados },
    );
  } catch (erro) {
    if (erro instanceof SessaoInvalida)
      return Response.json(
        { erro: "Sessão inválida ou expirada." },
        { status: 401, headers: cabecalhosPrivados },
      );
    return indisponivel();
  }
}
