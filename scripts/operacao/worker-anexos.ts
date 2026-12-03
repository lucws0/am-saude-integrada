import { criarBanco } from "../../src/shared/database/conexao";
import { carregarChaveiro } from "../../src/shared/crypto/campos";
import { criarStoragePrivado } from "../../src/shared/storage/provedor";
import { criarClamav } from "../../src/shared/storage/antivirus";
import { configuracaoWorkerAnexos, executarCicloAnexos } from "../../src/workers/anexos";
import { validarAntivirus } from "../../src/workers/preflight-antivirus";
import { varrerProximoAnexo } from "../../src/workers/varrer-anexos";

let banco: ReturnType<typeof criarBanco> | undefined;
let interrompido = false;
const parar = () => {
  interrompido = true;
};
process.on("SIGTERM", parar);
process.on("SIGINT", parar);
try {
  // Um ciclo por invocação; agendador externo controla frequência e reinício.
  const config = configuracaoWorkerAnexos(process.env);
  const antivirus = criarClamav(process.env.CLAMAV_SOCKET ?? "");
  await validarAntivirus(antivirus);
  if (interrompido) throw new Error();
  const chaves = carregarChaveiro();
  const storage = await criarStoragePrivado();
  if (interrompido) throw new Error();
  banco = criarBanco(process.env.DATABASE_URL ?? "");
  const conexao = banco;
  const resumo = await executarCicloAnexos(
    config,
    () => varrerProximoAnexo(conexao, storage, chaves, antivirus, config.ator),
    () => !interrompido,
  );
  console.log(JSON.stringify({ ...resumo, interrompido }));
  if (resumo.falhas || interrompido) process.exitCode = 1;
} catch {
  console.error(JSON.stringify({ evento: "worker_anexos_falha", motivo: "ciclo_indisponivel" }));
  process.exitCode = 1;
} finally {
  try {
    await banco?.$disconnect();
  } catch {
    process.exitCode = 1;
  }
  process.off("SIGTERM", parar);
  process.off("SIGINT", parar);
}
