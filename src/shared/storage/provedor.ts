import { criarStorageS3, StorageIndisponivel } from "./s3";
import { criarStorageSupabase } from "./supabase";

export async function criarStoragePrivado(ambiente: NodeJS.ProcessEnv = process.env) {
  switch (ambiente.STORAGE_PROVIDER ?? "s3") {
    case "s3":
      return criarStorageS3(ambiente);
    case "supabase":
      return criarStorageSupabase(ambiente);
    default:
      throw new StorageIndisponivel();
  }
}
