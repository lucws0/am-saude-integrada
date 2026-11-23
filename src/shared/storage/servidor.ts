import "server-only";
import { obterBanco } from "../database/client";
import { carregarChaveiro } from "../crypto/campos";
import { criarStorageS3 } from "./s3";
import { criarServicoAnexos } from "./anexos";
import { limiteUpload } from "./validacao";

export async function obterServicoAnexos() {
  return criarServicoAnexos(
    obterBanco(),
    await criarStorageS3(),
    carregarChaveiro(),
    limiteUpload(process.env.UPLOAD_MAX_BYTES),
  );
}
