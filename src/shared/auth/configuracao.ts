export function configuracaoAuth(ambiente: NodeJS.ProcessEnv = process.env) {
  const secret = ambiente.NEXTAUTH_SECRET;
  if (!secret || Buffer.byteLength(secret) < 32)
    throw new Error("Configure NEXTAUTH_SECRET com pelo menos 32 bytes aleatórios.");
  if (!ambiente.NEXTAUTH_URL) throw new Error("Configure NEXTAUTH_URL explicitamente.");
  const url = new URL(ambiente.NEXTAUTH_URL);
  const producao = ambiente.NODE_ENV === "production";
  if (
    url.username ||
    url.password ||
    url.pathname !== "/" ||
    url.search ||
    url.hash ||
    !["http:", "https:"].includes(url.protocol) ||
    (producao && url.protocol !== "https:")
  ) {
    throw new Error("NEXTAUTH_URL deve ser uma origem válida, com HTTPS em produção.");
  }
  const secure = producao || url.protocol === "https:";
  const opcoes = { httpOnly: true, sameSite: "lax" as const, path: "/", secure };
  return {
    secret,
    origem: url.origin,
    secure,
    cookies: {
      sessionToken: {
        name: `${secure ? "__Secure-" : ""}next-auth.session-token`,
        options: opcoes,
      },
      csrfToken: { name: `${secure ? "__Host-" : ""}next-auth.csrf-token`, options: opcoes },
      callbackUrl: { name: `${secure ? "__Secure-" : ""}next-auth.callback-url`, options: opcoes },
    },
  };
}
