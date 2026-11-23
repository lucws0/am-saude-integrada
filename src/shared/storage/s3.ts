import {
  DeleteObjectCommand,
  GetBucketAclCommand,
  GetBucketPolicyStatusCommand,
  GetPublicAccessBlockCommand,
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { lerLimitado } from "./validacao";

export interface StoragePrivado {
  gravar(chave: string, dados: Buffer): Promise<void>;
  ler(chave: string): Promise<Buffer>;
  /** Idempotente: S3 não distingue chave ausente de exclusão concluída. */
  remover(chave: string): Promise<void>;
}
export class StorageIndisponivel extends Error {
  constructor() {
    super("Storage privado indisponível.");
  }
}
export async function criarStorageS3(
  ambiente: NodeJS.ProcessEnv = process.env,
): Promise<StoragePrivado> {
  try {
    const producao = ambiente.NODE_ENV === "production";
    const endpoint = new URL(ambiente.S3_ENDPOINT ?? "");
    const emulador = ambiente.S3_EMULADOR_LOCAL === "true";
    if (
      emulador &&
      (producao ||
        !["127.0.0.1", "localhost"].includes(endpoint.hostname) ||
        ambiente.S3_ACCESS_KEY_ID !== "S3RVER" ||
        ambiente.S3_SECRET_ACCESS_KEY !== "S3RVER")
    )
      throw new Error();
    if (endpoint.username || endpoint.password || endpoint.search || endpoint.hash)
      throw new Error();
    if (
      endpoint.protocol !== "https:" &&
      !(
        endpoint.protocol === "http:" &&
        !producao &&
        ["127.0.0.1", "localhost"].includes(endpoint.hostname)
      )
    )
      throw new Error();
    const bucket = ambiente.S3_BUCKET ?? "";
    if (
      !/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(bucket) ||
      !ambiente.S3_REGION ||
      !ambiente.S3_ACCESS_KEY_ID ||
      !ambiente.S3_SECRET_ACCESS_KEY
    )
      throw new Error();
    const cliente = new S3Client({
      endpoint: endpoint.href,
      region: ambiente.S3_REGION,
      forcePathStyle: ambiente.S3_FORCE_PATH_STYLE === "true",
      credentials: {
        accessKeyId: ambiente.S3_ACCESS_KEY_ID,
        secretAccessKey: ambiente.S3_SECRET_ACCESS_KEY,
      },
      maxAttempts: 2,
      requestChecksumCalculation: "WHEN_REQUIRED",
      responseChecksumValidation: "WHEN_REQUIRED",
    });
    if (!emulador) {
      const acl = await cliente.send(new GetBucketAclCommand({ Bucket: bucket }), {
        abortSignal: AbortSignal.timeout(10_000),
      });
      if (
        acl.Grants?.some(
          (g) =>
            g.Grantee?.URI?.includes("AllUsers") || g.Grantee?.URI?.includes("AuthenticatedUsers"),
        )
      )
        throw new Error();
    }
    if (
      producao &&
      (
        await cliente.send(new GetBucketPolicyStatusCommand({ Bucket: bucket }), {
          abortSignal: AbortSignal.timeout(10_000),
        })
      ).PolicyStatus?.IsPublic !== false
    )
      throw new Error();
    if (producao) {
      const bloqueio = (
        await cliente.send(new GetPublicAccessBlockCommand({ Bucket: bucket }), {
          abortSignal: AbortSignal.timeout(10_000),
        })
      ).PublicAccessBlockConfiguration;
      if (
        !bloqueio?.BlockPublicAcls ||
        !bloqueio.IgnorePublicAcls ||
        !bloqueio.BlockPublicPolicy ||
        !bloqueio.RestrictPublicBuckets
      )
        throw new Error();
    }
    const validar = (chave: string) => {
      if (!/^privado\/[0-9a-f-]{36}\/[0-9a-f-]{36}$/.test(chave)) throw new StorageIndisponivel();
    };
    return {
      async gravar(chave, dados) {
        try {
          validar(chave);
          await cliente.send(
            new PutObjectCommand({
              Bucket: bucket,
              Key: chave,
              Body: dados,
              ContentType: "application/octet-stream",
              ...(producao ? { ServerSideEncryption: "AES256" as const } : {}),
            }),
            { abortSignal: AbortSignal.timeout(30_000) },
          );
        } catch {
          throw new StorageIndisponivel();
        }
      },
      async remover(chave) {
        try {
          validar(chave);
          await cliente.send(new DeleteObjectCommand({ Bucket: bucket, Key: chave }), {
            abortSignal: AbortSignal.timeout(30_000),
          });
        } catch {
          throw new StorageIndisponivel();
        }
      },
      async ler(chave) {
        try {
          validar(chave);
          const resposta = await cliente.send(
            new GetObjectCommand({ Bucket: bucket, Key: chave }),
            { abortSignal: AbortSignal.timeout(30_000) },
          );
          if (
            !resposta.Body ||
            !resposta.ContentLength ||
            resposta.ContentLength > 15 * 1024 * 1024
          )
            throw new Error();
          return await lerLimitado(resposta.Body as AsyncIterable<Uint8Array>, 15 * 1024 * 1024);
        } catch {
          throw new StorageIndisponivel();
        }
      },
    };
  } catch {
    throw new StorageIndisponivel();
  }
}
