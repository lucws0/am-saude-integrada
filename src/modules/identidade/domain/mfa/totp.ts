import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

export type Algoritmo = "sha1" | "sha256" | "sha512";
export function codigoTotp(
  segredo: Buffer,
  instante: number,
  digitos = 6,
  algoritmo: Algoritmo = "sha1",
): string {
  if (
    !Buffer.isBuffer(segredo) ||
    segredo.length < 20 ||
    !Number.isSafeInteger(instante) ||
    instante < 0 ||
    ![6, 8].includes(digitos) ||
    !["sha1", "sha256", "sha512"].includes(algoritmo)
  )
    throw new Error("Parâmetros TOTP inválidos");
  const contador = Buffer.alloc(8);
  contador.writeBigUInt64BE(BigInt(Math.floor(instante / 30_000)));
  const hash = createHmac(algoritmo, segredo).update(contador).digest();
  const offset = hash[hash.length - 1] & 15;
  return ((hash.readUInt32BE(offset) & 0x7fffffff) % 10 ** digitos)
    .toString()
    .padStart(digitos, "0");
}
export function conferirTotp(
  segredo: Buffer,
  codigo: string,
  instante: number,
  ultimo: number,
): number | null {
  if (typeof codigo !== "string" || !/^\d{6}$/.test(codigo)) return null;
  const atual = Math.floor(instante / 30_000);
  // Janela fixa de ±1 passo; todos os candidatos são comparados.
  let encontrado: number | null = null;
  for (const contador of [atual - 1, atual, atual + 1]) {
    if (contador < 0) continue;
    const igual = timingSafeEqual(
      Buffer.from(codigoTotp(segredo, contador * 30_000)),
      Buffer.from(codigo),
    );
    if (igual && contador > ultimo) encontrado = Math.max(encontrado ?? -1, contador);
  }
  return encontrado;
}
export function novoSegredo() {
  return randomBytes(20);
}
export function base32(bytes: Buffer): string {
  const alfabeto = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bits = 0,
    valor = 0,
    texto = "";
  for (const byte of bytes) {
    valor = (valor << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      texto += alfabeto[(valor >>> bits) & 31];
    }
  }
  if (bits) texto += alfabeto[(valor << (5 - bits)) & 31];
  return texto;
}
