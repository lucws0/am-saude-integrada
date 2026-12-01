import { open } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { constants } from "node:fs";
import { lerConfiguracao, abrirDump, LIMITE_ENSAIO } from "./seguranca";
import { comBanco, alvoVazio, restaurarDump } from "./banco";
export async function restore(config: string, arquivo: string) {
  const c = await lerConfiguracao(config);
  const handle = await open(arquivo, constants.O_RDONLY | constants.O_NOFOLLOW);
  let dados: Buffer;
  try {
    const info = await handle.stat();
    if (
      !info.isFile() ||
      info.uid !== process.getuid?.() ||
      (info.mode & 0o077) !== 0 ||
      info.size > LIMITE_ENSAIO + 4096
    )
      throw new Error();
    dados = await handle.readFile();
  } finally {
    await handle.close();
  }
  const { conteudo } = abrirDump(dados, c);
  await comBanco(c, async (cliente) => {
    await alvoVazio(cliente);
    await restaurarDump(c, conteudo);
  });
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    if (process.argv.length !== 4) throw new Error();
    await restore(process.argv[2], process.argv[3]);
    console.info(
      "Restore sintético concluído; execute as consultas de conferência antes de registrar o ensaio.",
    );
  } catch {
    console.error(
      "Restore recusado. Verifique opt-in, propriedade, banco vazio, chave e integridade do arquivo.",
    );
    process.exitCode = 1;
  }
}
