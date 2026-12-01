import { constants } from "node:fs";
import { open, readdir, unlink } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { conferirPastaPrivada } from "./seguranca";
import { lerTrilhaContatos } from "./trilha-contatos";
import {
  conferirInventarioTrilhas,
  criarInventarioTrilhas,
  entradaInventarioTrilha,
  hashInventarioTrilhas,
  inventarioTrilhasSchema,
  type EntradaInventarioTrilhas,
} from "../../src/shared/operacao/inventario-trilhas";

const LIMITE = 512 * 1024;
async function listarTrilhas(pasta: string) {
  await conferirPastaPrivada(join(pasta, ".verificacao"));
  const arquivos = await readdir(pasta, { withFileTypes: true });
  if (!arquivos.length || arquivos.length > 1000)
    throw new Error("Quantidade de arquivos inválida.");
  const entradas: EntradaInventarioTrilhas[] = [];
  for (const arquivo of arquivos) {
    if (!arquivo.isFile() || !/^[a-f0-9-]{36}\.json$/.test(arquivo.name))
      throw new Error("Pasta de trilhas contém entrada não permitida.");
    entradas.push(
      entradaInventarioTrilha(arquivo.name, await lerTrilhaContatos(join(pasta, arquivo.name))),
    );
  }
  return entradas;
}
function separarInventario(pasta: string, arquivo: string) {
  if (resolve(pasta) === dirname(resolve(arquivo)))
    throw new Error("Guarde o inventário fora da pasta exclusiva de trilhas.");
}
export async function inventariarPastaTrilhas(pasta: string, arquivo: string) {
  separarInventario(pasta, arquivo);
  const inventario = criarInventarioTrilhas(await listarTrilhas(pasta));
  await conferirPastaPrivada(arquivo);
  const h = await open(arquivo, "wx", 0o600);
  try {
    await h.writeFile(JSON.stringify(inventario));
    await h.sync();
  } catch {
    await h.close();
    await unlink(arquivo);
    throw new Error("Gravação de inventário indisponível.");
  }
  await h.close();
  return {
    inventarioId: inventario.id,
    arquivos: inventario.arquivos.length,
    hashEsperado: hashInventarioTrilhas(inventario),
  };
}
export async function conferirPastaTrilhas(pasta: string, arquivo: string, hashEsperado: string) {
  separarInventario(pasta, arquivo);
  await conferirPastaPrivada(arquivo);
  const h = await open(arquivo, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  let dados: string;
  try {
    const s = await h.stat();
    if (!s.isFile() || s.uid !== process.getuid?.() || (s.mode & 0o077) !== 0 || s.size > LIMITE)
      throw new Error("Arquivo de inventário inválido.");
    const buffer = Buffer.alloc(LIMITE + 1);
    let total = 0;
    while (total < buffer.length) {
      const { bytesRead } = await h.read(buffer, total, buffer.length - total, null);
      if (!bytesRead) break;
      total += bytesRead;
    }
    if (total > LIMITE) throw new Error("Inventário excede limite.");
    dados = buffer.subarray(0, total).toString("utf8");
  } finally {
    await h.close();
  }
  const inventario = inventarioTrilhasSchema.parse(JSON.parse(dados));
  // Confere o checkpoint antes de abrir o conjunto de arquivos.
  if (hashInventarioTrilhas(inventario) !== hashEsperado) throw new Error("Checkpoint divergente.");
  return conferirInventarioTrilhas(inventario, hashEsperado, await listarTrilhas(pasta));
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const [, , acao, pasta, arquivo, hash] = process.argv;
    if (acao === "criar" && process.argv.length === 5)
      console.info(JSON.stringify(await inventariarPastaTrilhas(pasta, arquivo)));
    else if (acao === "conferir" && process.argv.length === 6)
      console.info(JSON.stringify(await conferirPastaTrilhas(pasta, arquivo, hash)));
    else throw new Error();
  } catch {
    console.error("Inventário recusado. Confira checkpoint, conjunto e permissões dos arquivos.");
    process.exitCode = 1;
  }
}
