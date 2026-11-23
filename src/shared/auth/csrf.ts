import { createHash, timingSafeEqual } from "node:crypto";
/** Double-submit NextAuth v4.24.15: token e SHA256(token + secret) no cookie HttpOnly. */
export function csrfValido(cookie: string | undefined, cabecalho: string | null, secret: string) {
  if (!cookie || !cabecalho) return false;
  const partes = cookie.split("|");
  if (
    partes.length !== 2 ||
    !/^[a-f0-9]{64}$/.test(partes[0]) ||
    !/^[a-f0-9]{64}$/.test(partes[1]) ||
    !/^[a-f0-9]{64}$/.test(cabecalho)
  )
    return false;
  const esperado = createHash("sha256").update(`${partes[0]}${secret}`).digest("hex");
  return (
    timingSafeEqual(Buffer.from(partes[1]), Buffer.from(esperado)) &&
    timingSafeEqual(Buffer.from(cabecalho), Buffer.from(partes[0]))
  );
}
