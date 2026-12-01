import { open } from "node:fs/promises";
import { constants } from "node:fs";
import { avaliarSupervisao } from "../../src/shared/operacao/supervisao-workers";

// JSON privado fornecido explicitamente; sem dotenv, rede, DB ou envio de alertas.
async function main() {
  if (process.argv.length !== 4 || process.argv[2] !== "--validar") throw new Error();
  const arquivo = await open(
    process.argv[3],
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
  );
  let entrada: unknown;
  try {
    const stat = await arquivo.stat();
    if (!stat.isFile() || stat.size > 16384) throw new Error();
    const bytes = Buffer.alloc(16385);
    const { bytesRead } = await arquivo.read(bytes, 0, bytes.length, 0);
    if (bytesRead > 16384) throw new Error();
    entrada = JSON.parse(bytes.subarray(0, bytesRead).toString("utf8"));
  } finally {
    await arquivo.close();
  }
  const relatorio = avaliarSupervisao(entrada, process.env);
  console.info(JSON.stringify(relatorio));
  process.exitCode = relatorio.saida;
}
main().catch(() => {
  console.info(
    JSON.stringify({
      worker: "desconhecido",
      status: "ausente",
      codigo: "evidencia_invalida",
      saida: 1,
    }),
  );
  process.exitCode = 1;
});
