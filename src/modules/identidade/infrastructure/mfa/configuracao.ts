import "server-only";
import { z } from "zod";
import { criarCofreMfa } from "../../application/mfa/cofre";

/** Independente do gate: o login deve falhar fechado para contas já ativas. */
export function obterCofreMfa(ambiente: NodeJS.ProcessEnv = process.env) {
  try {
    const id = z.string().regex(/^[\w-]{1,64}$/);
    const config = z
      .strictObject({
        ativa: id,
        chaves: z
          .record(id, z.string())
          .refine((c) => Object.keys(c).length >= 1 && Object.keys(c).length <= 32),
      })
      .parse(JSON.parse(ambiente.MFA_KEYRING ?? ""));
    const chaves = new Map(
      Object.entries(config.chaves).map(([keyId, valor]) => {
        const chave = Buffer.from(valor, "base64");
        if (chave.length !== 32 || chave.toString("base64") !== valor) throw new Error();
        return [keyId, chave] as const;
      }),
    );
    return criarCofreMfa(config.ativa, chaves);
  } catch {
    throw new Error("Configuração MFA indisponível");
  }
}
/** Lança em configuração ausente/inválida; nunca habilita login ou ativação. */
export function validarMfaConfigurado(ambiente: NodeJS.ProcessEnv = process.env): true {
  obterCofreMfa(ambiente);
  return true;
}
export function cadastroMfaLiberado() {
  return process.env.AM_MFA_LOGIN_INTEGRADO === "true";
}
