import { parseArgs } from "node:util";
import { criarBanco } from "../../src/shared/database/conexao";
import { executarSeedFicticio, validarAmbienteSeed } from "./executar";

let banco: ReturnType<typeof criarBanco> | undefined;
try {
  const { values } = parseArgs({ options: { help: { type: "boolean" } }, strict: true });
  if (values.help) {
    console.info(
      "Seed local fictício: configure NODE_ENV=development, DATABASE_URL, SEED_FICTICIO_CONFIRMAR=SIM, SEED_FICTICIO_BANCO e SEED_FICTICIO_SENHA em ambiente privado. Não cria administrador nem redefine senhas. Consulte docs/operacao/bootstrap.md.",
    );
  } else {
    validarAmbienteSeed(process.env);
    banco = criarBanco(process.env.DATABASE_URL!);
    const criados = await executarSeedFicticio(banco, process.env);
    console.info(
      `Seed fictício concluído: ${criados.usuarios} usuários, ${criados.profissionais} profissionais e ${criados.salas} salas criados. Nenhuma senha existente alterada; administrador é provisionado separadamente.`,
    );
  }
} catch {
  console.error(
    "Seed fictício não executado. Confira configuração privada, banco dedicado, migrations e conflitos. Nenhuma credencial é exibida.",
  );
  process.exitCode = 1;
} finally {
  await banco?.$disconnect();
}
