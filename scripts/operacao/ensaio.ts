import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { backup } from "./backup";
import { restore } from "./restore";
import { comBanco, alvoVazio } from "./banco";
import { lerConfiguracao, type Configuracao } from "./seguranca";
export async function conferirFixture(c: Configuracao) {
  await comBanco(c, async (cliente) => {
    // Nomes literais. Não executar SQL recebido do arquivo/configuração.
    const r = await cliente.query("SELECT id,marcador FROM public.ensaio_operacao ORDER BY id");
    if (
      JSON.stringify(r.rows) !==
      JSON.stringify([
        { id: 1, marcador: "sintetico-a" },
        { id: 2, marcador: "sintetico-b" },
      ])
    )
      throw new Error("Fixture não corresponde ao ensaio.");
  });
}
export async function ensaiar(origem: string, destino: string, arquivo: string) {
  const a = await lerConfiguracao(origem),
    b = await lerConfiguracao(destino);
  if (a.config.ambienteId !== b.config.ambienteId || a.config.banco === b.config.banco)
    throw new Error("Ensaio exige bancos distintos no mesmo ambiente.");
  await conferirFixture(a);
  await comBanco(b, alvoVazio);
  await backup(origem, arquivo);
  await restore(destino, arquivo);
  await conferirFixture(b);
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    if (process.argv.length !== 5) throw new Error();
    await ensaiar(process.argv[2], process.argv[3], process.argv[4]);
    console.info(
      "Ensaio sintético de backup/restore conferido. Não comprova produção ou recuperação clínica.",
    );
  } catch {
    console.error(
      "Ensaio recusado ou incompleto. Preserve a cópia cifrada e revise o ambiente com o operador.",
    );
    process.exitCode = 1;
  }
}
