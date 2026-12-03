import { type Antivirus, VarreduraIndisponivel } from "../shared/storage/antivirus";

/** EICAR é um padrão de teste inofensivo; nunca é gravado ou enviado ao storage. */
export async function validarAntivirus(antivirus: Antivirus) {
  const limpo = Buffer.from("Verificacao operacional do antivirus AM Saude.");
  const eicar = Buffer.from(
    "X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*",
    "ascii",
  );
  try {
    if ((await antivirus.verificar(limpo)) !== "limpo") throw new Error();
    if ((await antivirus.verificar(eicar)) !== "infectado") throw new Error();
  } catch {
    throw new VarreduraIndisponivel();
  } finally {
    limpo.fill(0);
    eicar.fill(0);
  }
}
