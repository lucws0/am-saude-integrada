import { open, unlink } from "node:fs/promises";
import { constants } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { conferirPastaPrivada } from "./seguranca";
import { trilhaContatosSchema } from "../../src/modules/privacidade/domain/trilha-contatos";

const LIMITE = 8192;
/** Guarda o envelope; autenticidade é verificada pelo servidor na importação. */
export async function guardarTrilhaContatos(arquivo: string, entrada: unknown) {
  const dados = Buffer.from(JSON.stringify(trilhaContatosSchema.parse(entrada)));
  if (dados.length > LIMITE) throw new Error("Trilha excede limite.");
  await conferirPastaPrivada(arquivo);
  const h = await open(arquivo, "wx", 0o600);
  try {
    await h.writeFile(dados);
    await h.sync();
  } catch {
    await h.close();
    await unlink(arquivo);
    throw new Error("Gravação de trilha indisponível.");
  }
  await h.close();
}
export async function lerTrilhaContatos(arquivo: string) {
  await conferirPastaPrivada(arquivo);
  const h = await open(arquivo, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const s = await h.stat();
    if (!s.isFile() || s.uid !== process.getuid?.() || (s.mode & 0o077) !== 0 || s.size > LIMITE)
      throw new Error("Arquivo de trilha inválido.");
    return trilhaContatosSchema.parse(JSON.parse(await h.readFile("utf8")));
  } finally {
    await h.close();
  }
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const [, , acao, arquivo] = process.argv;
    if (process.argv.length !== 4) throw new Error();
    if (acao === "guardar") {
      const partes: Buffer[] = [];
      let bytes = 0;
      for await (const parte of process.stdin) {
        const b = Buffer.from(parte);
        bytes += b.length;
        if (bytes > LIMITE) throw new Error();
        partes.push(b);
      }
      await guardarTrilhaContatos(arquivo, JSON.parse(Buffer.concat(partes).toString("utf8")));
      console.info("Envelope de trilha guardado; importação exige autenticação no servidor.");
    } else if (acao === "ler") {
      process.stdout.write(JSON.stringify(await lerTrilhaContatos(arquivo)));
    } else throw new Error();
  } catch {
    console.error("Operação recusada. Confira formato, tamanho e destino privado da trilha.");
    process.exitCode = 1;
  }
}
