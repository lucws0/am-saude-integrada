import { createCipheriv, createDecipheriv, createSecretKey, randomBytes } from "node:crypto";
export type EscopoMfa = { clinicaId: string; usuarioId: string };
export interface CofreMfa {
  cifrar(segredo: Buffer, escopo: EscopoMfa): Promise<string>;
  abrir(envelope: string, escopo: EscopoMfa): Promise<Buffer>;
}
/** Adapter sem leitura de ambiente; chave exclusiva do MFA, IDs históricos imutáveis. */
export function criarCofreMfa(ativa: string, chaves: ReadonlyMap<string, Buffer>): CofreMfa {
  if (!/^[\w-]{1,64}$/.test(ativa) || !chaves.has(ativa)) throw new Error("Cofre MFA indisponível");
  const chaveiro = new Map(
    [...chaves].map(([id, chave]) => {
      if (!/^[\w-]{1,64}$/.test(id) || chave.length !== 32)
        throw new Error("Cofre MFA indisponível");
      return [id, createSecretKey(chave)] as const;
    }),
  );
  const aad = (id: string, e: EscopoMfa) =>
    Buffer.from(JSON.stringify(["am-mfa", 1, id, e.clinicaId, e.usuarioId]));
  return {
    async cifrar(segredo, escopo) {
      if (!Buffer.isBuffer(segredo) || segredo.length !== 20)
        throw new Error("Cofre MFA indisponível");
      const nonce = randomBytes(12);
      const cifra = createCipheriv("aes-256-gcm", chaveiro.get(ativa)!, nonce);
      cifra.setAAD(aad(ativa, escopo));
      const dados = Buffer.concat([cifra.update(segredo), cifra.final()]);
      return JSON.stringify([
        1,
        ativa,
        nonce.toString("base64"),
        cifra.getAuthTag().toString("base64"),
        dados.toString("base64"),
      ]);
    },
    async abrir(envelope, escopo) {
      try {
        if (envelope.length > 2048) throw new Error();
        const partes: unknown = JSON.parse(envelope);
        if (!Array.isArray(partes) || partes.length !== 5) throw new Error();
        const [v, id, nonce, tag, dados] = partes;
        if (
          v !== 1 ||
          typeof id !== "string" ||
          !chaveiro.has(id) ||
          ![nonce, tag, dados].every((p) => typeof p === "string")
        )
          throw new Error();
        const decodificar = (valor: string, tamanho: number) => {
          const bytes = Buffer.from(valor, "base64");
          if (bytes.length !== tamanho || bytes.toString("base64") !== valor) throw new Error();
          return bytes;
        };
        const iv = decodificar(nonce, 12),
          auth = decodificar(tag, 16),
          cifraBytes = decodificar(dados, 20);
        const cifra = createDecipheriv("aes-256-gcm", chaveiro.get(id)!, iv);
        cifra.setAAD(aad(id, escopo));
        cifra.setAuthTag(auth);
        const segredo = Buffer.concat([cifra.update(cifraBytes), cifra.final()]);
        if (segredo.length !== 20) throw new Error();
        return segredo;
      } catch {
        throw new Error("Cofre MFA indisponível");
      }
    },
  };
}
