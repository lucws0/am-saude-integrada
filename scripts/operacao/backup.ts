import { open, unlink } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { lerConfiguracao, cifrarDump, conferirPastaPrivada } from "./seguranca";
import { comBanco, obterDump } from "./banco";
export async function backup(config: string, arquivo: string) {
  const c = await lerConfiguracao(config);
  await conferirPastaPrivada(arquivo);
  const dados = await comBanco(c, () => obterDump(c));
  const cifra = cifrarDump(dados, c);
  // wx recusa arquivo existente e symlink. Apenas bytes cifrados vão ao disco.
  const handle = await open(arquivo, "wx", 0o600);
  try {
    await handle.writeFile(cifra);
    await handle.sync();
  } catch {
    await handle.close();
    await unlink(arquivo);
    throw new Error("Gravação indisponível.");
  }
  await handle.close();
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    if (process.argv.length !== 4) throw new Error();
    await backup(process.argv[2], process.argv[3]);
    console.info(
      "Backup cifrado de ensaio concluído. Objetos e chaves exigem procedimento separado.",
    );
  } catch {
    console.error(
      "Backup recusado. Verifique opt-in, propriedade, configuração privada e ferramentas locais.",
    );
    process.exitCode = 1;
  }
}
