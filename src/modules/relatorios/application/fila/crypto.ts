import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { z } from "zod";
import { LIMITE_BYTES_CSV } from "../../domain/exportacao";
const base64 = z.string().refine((s) => Buffer.from(s, "base64").toString("base64") === s);
const keyringSchema = z.strictObject({
  ativa: z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/),
  chaves: z.record(
    z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/),
    base64.refine((s) => Buffer.from(s, "base64").length === 32),
  ),
});
const envelopeSchema = z.strictObject({
  v: z.literal(1),
  kid: z.string().max(64),
  iv: base64.refine((s) => Buffer.from(s, "base64").length === 12),
  tag: base64.refine((s) => Buffer.from(s, "base64").length === 16),
  dados: base64.refine((s) => Buffer.from(s, "base64").length <= LIMITE_BYTES_CSV),
});
export function chaveiroRelatorios(raw: string | undefined) {
  let ring: z.infer<typeof keyringSchema>;
  try {
    ring = keyringSchema.parse(JSON.parse(raw ?? ""));
    if (!Object.hasOwn(ring.chaves, ring.ativa)) throw new Error();
  } catch {
    throw new Error("Chaveiro de relatórios inválido.");
  }
  const aad = (c: { clinicaId: string; id: string; atorId: string; formato: string }) =>
    Buffer.from(JSON.stringify(["relatorios", 1, c.clinicaId, c.id, c.atorId, c.formato]));
  return {
    cifrar(conteudo: Buffer, contexto: Parameters<typeof aad>[0]) {
      if (!conteudo.length || conteudo.length > LIMITE_BYTES_CSV)
        throw new Error("Artefato inválido.");
      const iv = randomBytes(12);
      const cipher = createCipheriv(
        "aes-256-gcm",
        Buffer.from(ring.chaves[ring.ativa], "base64"),
        iv,
      );
      cipher.setAAD(aad(contexto));
      const dados = Buffer.concat([cipher.update(conteudo), cipher.final()]);
      return {
        v: 1,
        kid: ring.ativa,
        iv: iv.toString("base64"),
        tag: cipher.getAuthTag().toString("base64"),
        dados: dados.toString("base64"),
      };
    },
    abrir(raw: unknown, contexto: Parameters<typeof aad>[0]) {
      try {
        const e = envelopeSchema.parse(raw);
        if (!Object.hasOwn(ring.chaves, e.kid)) throw new Error();
        const decipher = createDecipheriv(
          "aes-256-gcm",
          Buffer.from(ring.chaves[e.kid], "base64"),
          Buffer.from(e.iv, "base64"),
        );
        decipher.setAAD(aad(contexto));
        decipher.setAuthTag(Buffer.from(e.tag, "base64"));
        return Buffer.concat([decipher.update(Buffer.from(e.dados, "base64")), decipher.final()]);
      } catch {
        throw new Error("Artefato indisponível.");
      }
    },
  };
}
