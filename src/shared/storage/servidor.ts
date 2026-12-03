import "server-only";
import { obterBanco } from "../database/client";
import { carregarChaveiro } from "../crypto/campos";
import { criarStoragePrivado } from "./provedor";
import { criarServicoAnexos } from "./anexos";
import { limiteUpload } from "./validacao";

export async function obterServicoAnexos() {
  return criarServicoAnexos(
    obterBanco(),
    await criarStoragePrivado(),
    carregarChaveiro(),
    limiteUpload(process.env.UPLOAD_MAX_BYTES),
  );
}
