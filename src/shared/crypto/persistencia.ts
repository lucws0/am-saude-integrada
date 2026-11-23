import type { Prisma } from "../database/generated/prisma/client";
import {
  CriptografiaIndisponivel,
  type ChaveiroClinico,
  type ContextoClinico,
  type EnvelopeClinico,
} from "./campos";

/** O envelope só pode sair desta transação junto com o registro e a auditoria. */
export async function cifrarPersistente(
  tx: Prisma.TransactionClient,
  chaves: ChaveiroClinico,
  texto: string,
  contexto: ContextoClinico,
) {
  try {
    return await reservarEnvelope(tx, chaves, chaves.cifrar(texto, contexto));
  } catch {
    throw new CriptografiaIndisponivel();
  }
}
export async function reservarEnvelope(
  tx: Prisma.TransactionClient,
  chaves: ChaveiroClinico,
  envelope: EnvelopeClinico,
) {
  try {
    await tx.$executeRaw`INSERT INTO "ChaveClinica" (id, fingerprint) VALUES (${chaves.keyId}, ${chaves.fingerprint}) ON CONFLICT (id) DO NOTHING`;
    const chave = await tx.$queryRaw<
      { fingerprint: string }[]
    >`SELECT fingerprint FROM "ChaveClinica" WHERE id = ${chaves.keyId}`;
    if (chave[0]?.fingerprint !== chaves.fingerprint) throw new Error();
    // A restrição única também recusa colisões entre instâncias concorrentes.
    await tx.$executeRaw`INSERT INTO "NonceClinico" ("keyId", nonce) VALUES (${envelope.keyId}, ${envelope.nonce})`;
    return envelope;
  } catch {
    throw new CriptografiaIndisponivel();
  }
}
