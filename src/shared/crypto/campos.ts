import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createSecretKey,
  randomBytes,
} from "node:crypto";
import { z } from "zod";

const recursos = ["notaPrivada", "registroPsicologico", "fisioterapia"] as const;
export const contextoSchema = z
  .object({
    clinicaId: z.uuid(),
    recurso: z.enum(recursos),
    registroId: z.uuid(),
    campo: z.union([z.literal("conteudoCifrado"), z.string().regex(/^arquivo:[0-9a-f-]{36}$/)]),
  })
  .strict();
export type ContextoClinico = z.infer<typeof contextoSchema>;
export const contextoLinkSessaoSchema = z.strictObject({
  clinicaId: z.uuid(),
  recurso: z.literal("sessao"),
  registroId: z.uuid(),
  campo: z.literal("linkTeleatendimentoCifrado"),
});
export type ContextoLinkSessao = z.infer<typeof contextoLinkSessaoSchema>;
export const contextoExportacaoTitularSchema = z.strictObject({
  clinicaId: z.uuid(),
  recurso: z.literal("exportacaoTitular"),
  solicitacaoId: z.uuid(),
  registroId: z.uuid(),
  campo: z.literal("conteudoCifrado"),
});
export type ContextoExportacaoTitular = z.infer<typeof contextoExportacaoTitularSchema>;
type ContextoProtegido = ContextoClinico | ContextoLinkSessao | ContextoExportacaoTitular;

export class CriptografiaIndisponivel extends Error {
  constructor() {
    super("Não foi possível proteger ou abrir o conteúdo clínico.");
    this.name = "CriptografiaIndisponivel";
  }
}
const base64 = (tamanho?: number) =>
  z
    .string()
    .max(13_981_016)
    .refine((s) => {
      const b = Buffer.from(s, "base64");
      return b.toString("base64") === s && (tamanho === undefined || b.length === tamanho);
    });
const keyIdSchema = z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/);
const envelopeSchema = z
  .object({
    v: z.literal(1),
    alg: z.literal("A256GCM"),
    keyId: keyIdSchema,
    nonce: base64(12),
    tag: base64(16),
    cifra: base64(),
  })
  .strict();
export type EnvelopeClinico = z.infer<typeof envelopeSchema>;
const MAX_BYTES = 1_048_576;

/** Segredos só em memória; IDs históricos nunca devem ser reutilizados com outra chave. */
export function criarChaveiro(configuracao: unknown) {
  try {
    const config = z
      .object({
        ativa: keyIdSchema,
        chaves: z.record(keyIdSchema, base64(32)).refine((v) => Object.keys(v).length <= 32),
      })
      .strict()
      .parse(configuracao);
    if (!Object.hasOwn(config.chaves, config.ativa)) throw new Error();
    const chaves = new Map(
      Object.entries(config.chaves).map(([id, valor]) => [
        id,
        createSecretKey(Buffer.from(valor, "base64")),
      ]),
    );
    const chave = (id: string) => {
      const k = chaves.get(id);
      if (!k) throw new CriptografiaIndisponivel();
      return k;
    };
    function aad(contexto: ContextoProtegido, keyId: string) {
      if (contexto.recurso === "exportacaoTitular") {
        const c = contextoExportacaoTitularSchema.parse(contexto);
        return Buffer.from(
          JSON.stringify([
            "am-privacidade-exportacao",
            1,
            "A256GCM",
            keyId,
            c.clinicaId,
            c.solicitacaoId,
            c.registroId,
            c.campo,
          ]),
        );
      }
      const c =
        contexto.recurso === "sessao"
          ? contextoLinkSessaoSchema.parse(contexto)
          : contextoSchema.parse(contexto);
      return Buffer.from(
        JSON.stringify([
          "am-clinico",
          1,
          "A256GCM",
          keyId,
          c.clinicaId,
          c.recurso,
          c.registroId,
          c.campo,
        ]),
      );
    }
    function cifrarBytes(bytes: Buffer, contexto: ContextoProtegido): EnvelopeClinico {
      const nonce = randomBytes(12);
      const cifra = createCipheriv("aes-256-gcm", chave(config.ativa), nonce, {
        authTagLength: 16,
      });
      cifra.setAAD(aad(contexto, config.ativa));
      const dados = Buffer.concat([cifra.update(bytes), cifra.final()]);
      return Object.freeze({
        v: 1,
        alg: "A256GCM",
        keyId: config.ativa,
        nonce: nonce.toString("base64"),
        tag: cifra.getAuthTag().toString("base64"),
        cifra: dados.toString("base64"),
      });
    }
    function abrirBytes(valor: unknown, contexto: ContextoProtegido): Buffer {
      const e = envelopeSchema.parse(valor);
      const cifra = createDecipheriv(
        "aes-256-gcm",
        chave(e.keyId),
        Buffer.from(e.nonce, "base64"),
        { authTagLength: 16 },
      );
      cifra.setAAD(aad(contexto, e.keyId));
      cifra.setAuthTag(Buffer.from(e.tag, "base64"));
      return Buffer.concat([cifra.update(Buffer.from(e.cifra, "base64")), cifra.final()]);
    }
    return Object.freeze({
      keyId: config.ativa,
      fingerprint: createHash("sha256").update(chave(config.ativa).export()).digest("hex"),
      cifrar(texto: string, contexto: ContextoClinico): EnvelopeClinico {
        try {
          if (typeof texto !== "string" || Buffer.byteLength(texto) > MAX_BYTES) throw new Error();
          if (contexto.campo !== "conteudoCifrado") throw new Error();
          return cifrarBytes(Buffer.from(texto), contexto);
        } catch {
          throw new CriptografiaIndisponivel();
        }
      },
      abrir(valor: unknown, contexto: ContextoClinico): string {
        try {
          if (contexto.campo !== "conteudoCifrado") throw new Error();
          const bytes = abrirBytes(valor, contexto);
          if (bytes.length > MAX_BYTES) throw new Error();
          return bytes.toString("utf8");
        } catch {
          throw new CriptografiaIndisponivel();
        }
      },
      cifrarExportacaoTitular(texto: string, contexto: ContextoExportacaoTitular): EnvelopeClinico {
        try {
          contextoExportacaoTitularSchema.parse(contexto);
          if (typeof texto !== "string" || Buffer.byteLength(texto) > MAX_BYTES) throw new Error();
          return cifrarBytes(Buffer.from(texto), contexto);
        } catch {
          throw new CriptografiaIndisponivel();
        }
      },
      abrirExportacaoTitular(valor: unknown, contexto: ContextoExportacaoTitular): string {
        try {
          contextoExportacaoTitularSchema.parse(contexto);
          const b = abrirBytes(valor, contexto);
          if (b.length > MAX_BYTES) throw new Error();
          return b.toString("utf8");
        } catch {
          throw new CriptografiaIndisponivel();
        }
      },
      cifrarLinkSessao(texto: string, contexto: ContextoLinkSessao): EnvelopeClinico {
        try {
          contextoLinkSessaoSchema.parse(contexto);
          if (typeof texto !== "string" || Buffer.byteLength(texto) > 4096) throw new Error();
          return cifrarBytes(Buffer.from(texto), contexto);
        } catch {
          throw new CriptografiaIndisponivel();
        }
      },
      abrirLinkSessao(valor: unknown, contexto: ContextoLinkSessao): string {
        try {
          contextoLinkSessaoSchema.parse(contexto);
          const b = abrirBytes(valor, contexto);
          if (b.length > 4096) throw new Error();
          return b.toString("utf8");
        } catch {
          throw new CriptografiaIndisponivel();
        }
      },
      cifrarArquivo(bytes: Buffer, contexto: ContextoClinico): EnvelopeClinico {
        try {
          if (
            !Buffer.isBuffer(bytes) ||
            bytes.length > 10 * MAX_BYTES ||
            !contexto.campo.startsWith("arquivo:")
          )
            throw new Error();
          return cifrarBytes(bytes, contexto);
        } catch {
          throw new CriptografiaIndisponivel();
        }
      },
      abrirArquivo(valor: unknown, contexto: ContextoClinico): Buffer {
        try {
          if (!contexto.campo.startsWith("arquivo:")) throw new Error();
          const bytes = abrirBytes(valor, contexto);
          if (bytes.length > 10 * MAX_BYTES) throw new Error();
          return bytes;
        } catch {
          throw new CriptografiaIndisponivel();
        }
      },
    });
  } catch {
    throw new CriptografiaIndisponivel();
  }
}
export type ChaveiroClinico = ReturnType<typeof criarChaveiro>;

/** Sem fallback, chave padrão, leitura de NEXT_PUBLIC ou impressão da configuração. */
export function carregarChaveiro(
  ambiente: Readonly<Record<string, string | undefined>> = process.env,
) {
  try {
    return criarChaveiro(JSON.parse(ambiente.CLINICAL_KEYRING ?? ""));
  } catch {
    throw new CriptografiaIndisponivel();
  }
}
