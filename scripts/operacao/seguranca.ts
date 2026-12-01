import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { open, lstat, realpath } from "node:fs/promises";
import { constants } from "node:fs";
import { dirname, resolve } from "node:path";
import { z } from "zod";

// Deliberadamente só ensaio sintético local. Sem fallback para DATABASE_URL.
export const configSchema = z.strictObject({
  formato: z.literal(1),
  ambiente: z.literal("ensaio"),
  dados: z.literal("sinteticos"),
  ambienteId: z.uuid(),
  banco: z.string().regex(/^am_ops_[a-f0-9]{24}$/),
  proprietario: z.string().regex(/^am_ops_[a-z0-9_]{1,32}$/),
  urlEnv: z.string().regex(/^AM_OPS_[A-Z0-9_]+_URL$/),
});
export type Config = z.infer<typeof configSchema>;
export type Configuracao = ReturnType<typeof prepararConfiguracao>;
export function prepararConfiguracao(
  entrada: unknown,
  env: Readonly<Record<string, string | undefined>>,
) {
  const config = configSchema.parse(entrada);
  if (env.AM_OPS_OPT_IN !== `ensaio:${config.ambienteId}`) throw new Error("Opt-in ausente.");
  const token = env.AM_OPS_OWNER_TOKEN ?? "";
  if (!/^[a-f0-9]{64}$/.test(token)) throw new Error("Token de propriedade inválido.");
  const url = new URL(env[config.urlEnv] ?? "");
  if (
    url.protocol !== "postgresql:" ||
    !["127.0.0.1", "localhost"].includes(url.hostname) ||
    url.pathname !== `/${config.banco}` ||
    decodeURIComponent(url.username) !== config.proprietario ||
    !url.password ||
    url.search ||
    url.hash
  )
    throw new Error("Destino recusado.");
  const textoChave = env.AM_OPS_BACKUP_KEY ?? "",
    chave = Buffer.from(textoChave, "base64");
  if (chave.length !== 32 || chave.toString("base64") !== textoChave)
    throw new Error("Chave inválida.");
  const marcador = `am-ops:ensaio:${config.ambienteId}:${createHash("sha256").update(token).digest("hex")}`;
  return { config, url, marcador, chave };
}
export async function lerConfiguracao(
  caminho: string,
  env: Readonly<Record<string, string | undefined>> = process.env,
) {
  const handle = await open(caminho, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const info = await handle.stat();
    if (
      !info.isFile() ||
      (info.mode & 0o077) !== 0 ||
      info.uid !== process.getuid?.() ||
      info.size > 4096
    )
      throw new Error("Configuração deve ser arquivo privado do operador.");
    return prepararConfiguracao(JSON.parse(await handle.readFile("utf8")), env);
  } finally {
    await handle.close();
  }
}
export async function conferirPastaPrivada(arquivo: string) {
  const pasta = dirname(resolve(arquivo)),
    info = await lstat(pasta);
  if (
    !info.isDirectory() ||
    info.isSymbolicLink() ||
    (info.mode & 0o077) !== 0 ||
    info.uid !== process.getuid?.() ||
    (await realpath(pasta)) !== pasta
  )
    throw new Error("Destino exige diretório privado sem symlinks.");
}

export function conferirProprietario(
  c: Configuracao,
  linha: {
    nome: string;
    proprietario: string;
    usuario: string;
    marcador: string | null;
  },
) {
  if (
    linha.nome !== c.config.banco ||
    linha.proprietario !== c.config.proprietario ||
    linha.usuario !== c.config.proprietario ||
    linha.marcador !== c.marcador
  )
    throw new Error("Propriedade não comprovada.");
}
export function ambientePostgres(c: Configuracao): NodeJS.ProcessEnv {
  // Não herdar PGOPTIONS/PGSERVICE/passfile nem passar credenciais em argv/logs.
  return {
    NODE_ENV: process.env.NODE_ENV ?? "test",
    PATH: process.env.PATH,
    LANG: "C",
    PGHOST: c.url.hostname,
    PGPORT: c.url.port || "5432",
    PGDATABASE: c.config.banco,
    PGUSER: c.config.proprietario,
    PGPASSWORD: decodeURIComponent(c.url.password),
    PGCONNECT_TIMEOUT: "5",
    PGSSLMODE: "disable",
    PGPASSFILE: "/dev/null",
  };
}
const cabecalhoSchema = z.strictObject({
  formato: z.literal(1),
  ambienteId: z.uuid(),
  banco: z.string().regex(/^am_ops_[a-f0-9]{24}$/),
  nonce: z.string().regex(/^[a-f0-9]{24}$/),
  criadoEm: z.iso.datetime(),
});
const magic = Buffer.from("AMOPS01\n");
export const LIMITE_ENSAIO = 64 * 1024 * 1024;
export function cifrarDump(dados: Buffer, c: Configuracao) {
  if (!dados.length || dados.length > LIMITE_ENSAIO)
    throw new Error("Dump excede limite de ensaio.");
  const nonce = randomBytes(12);
  const header = Buffer.from(
    JSON.stringify({
      formato: 1,
      ambienteId: c.config.ambienteId,
      banco: c.config.banco,
      nonce: nonce.toString("hex"),
      criadoEm: new Date().toISOString(),
    }),
  );
  const len = Buffer.alloc(4);
  len.writeUInt32BE(header.length);
  const aad = Buffer.concat([magic, len, header]),
    cipher = createCipheriv("aes-256-gcm", c.chave, nonce);
  cipher.setAAD(aad);
  return Buffer.concat([aad, cipher.update(dados), cipher.final(), cipher.getAuthTag()]);
}
export function abrirDump(dados: Buffer, c: Configuracao) {
  if (
    dados.length > LIMITE_ENSAIO + 4096 ||
    dados.length < magic.length + 4 + 16 ||
    !dados.subarray(0, magic.length).equals(magic)
  )
    throw new Error("Arquivo inválido.");
  const n = dados.readUInt32BE(magic.length),
    fim = magic.length + 4 + n;
  if (n > 2048 || fim + 16 >= dados.length) throw new Error("Cabeçalho inválido.");
  const h = cabecalhoSchema.parse(
    JSON.parse(dados.subarray(magic.length + 4, fim).toString("utf8")),
  );
  if (h.ambienteId !== c.config.ambienteId || h.banco === c.config.banco)
    throw new Error("Restauração exige outro banco no mesmo ensaio.");
  const dec = createDecipheriv("aes-256-gcm", c.chave, Buffer.from(h.nonce, "hex"));
  dec.setAAD(dados.subarray(0, fim));
  dec.setAuthTag(dados.subarray(-16));
  // Não entregar bytes ao pg_restore antes da autenticação GCM integral.
  const conteudo = Buffer.concat([dec.update(dados.subarray(fim, -16)), dec.final()]);
  if (conteudo.subarray(0, 5).toString() !== "PGDMP") throw new Error("Formato de dump inválido.");
  return { cabecalho: h, conteudo };
}
