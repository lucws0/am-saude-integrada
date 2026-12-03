import { StorageIndisponivel, type StoragePrivado } from "./s3";
import { lerLimitado } from "./validacao";

const MAX_OBJETO = 15 * 1024 * 1024;

/** Adapter de servidor: recebe envelopes já cifrados pela camada de aplicação. */
export async function criarStorageSupabase(
  ambiente: NodeJS.ProcessEnv = process.env,
  requisitar: typeof fetch = fetch,
): Promise<StoragePrivado> {
  try {
    const origem = new URL(ambiente.SUPABASE_URL ?? "");
    const bucket = ambiente.SUPABASE_STORAGE_BUCKET ?? "";
    const segredo = ambiente.SUPABASE_STORAGE_SECRET_KEY ?? "";
    if (
      origem.protocol !== "https:" ||
      !/^[a-z0-9]+\.supabase\.co$/.test(origem.hostname) ||
      origem.port ||
      origem.username ||
      origem.password ||
      origem.search ||
      origem.hash ||
      origem.pathname !== "/" ||
      !/^[a-z0-9][a-z0-9_-]{0,62}$/.test(bucket) ||
      !segredo ||
      segredo.trim() !== segredo ||
      /[\r\n]/.test(segredo)
    )
      throw new Error();
    const headers: Record<string, string> = { apikey: segredo };
    if (!segredo.startsWith("sb_secret_")) headers.Authorization = `Bearer ${segredo}`;
    async function consultar(caminho: string, opcoes: RequestInit = {}) {
      const resposta = await requisitar(new URL(`/storage/v1/${caminho}`, origem), {
        ...opcoes,
        headers: { ...headers, ...opcoes.headers },
        redirect: "error",
        cache: "no-store",
        signal: AbortSignal.timeout(30_000),
      });
      if (!resposta.ok) {
        await resposta.body?.cancel();
        throw new StorageIndisponivel();
      }
      return resposta;
    }
    async function exigirPrivado() {
      const resposta = await consultar(`bucket/${bucket}`);
      const dados: unknown = await resposta.json();
      if (
        !dados ||
        typeof dados !== "object" ||
        !("id" in dados) ||
        dados.id !== bucket ||
        !("public" in dados) ||
        dados.public !== false
      )
        throw new StorageIndisponivel();
    }
    function validar(chave: string) {
      if (!/^privado\/[0-9a-f-]{36}\/[0-9a-f-]{36}$/.test(chave)) throw new StorageIndisponivel();
    }
    await exigirPrivado();
    return {
      async gravar(chave, dados) {
        try {
          validar(chave);
          if (!Buffer.isBuffer(dados) || !dados.length || dados.length > MAX_OBJETO)
            throw new Error();
          await exigirPrivado();
          const resposta = await consultar(`object/${bucket}/${chave}`, {
            method: "POST",
            headers: { "Content-Type": "application/octet-stream", "x-upsert": "false" },
            body: new Uint8Array(dados),
          });
          await resposta.body?.cancel();
        } catch {
          throw new StorageIndisponivel();
        }
      },
      async ler(chave) {
        try {
          validar(chave);
          await exigirPrivado();
          const resposta = await consultar(`object/authenticated/${bucket}/${chave}`);
          const tamanho = resposta.headers.get("content-length");
          if (
            !resposta.body ||
            (tamanho !== null && (!/^\d+$/.test(tamanho) || Number(tamanho) > MAX_OBJETO))
          ) {
            await resposta.body?.cancel();
            throw new Error();
          }
          const leitor = resposta.body.getReader();
          async function* partes() {
            try {
              while (true) {
                const { done, value } = await leitor.read();
                if (done) break;
                yield value;
              }
            } finally {
              await leitor.cancel();
              leitor.releaseLock();
            }
          }
          return await lerLimitado(partes(), MAX_OBJETO);
        } catch {
          throw new StorageIndisponivel();
        }
      },
      async remover(chave) {
        try {
          validar(chave);
          await exigirPrivado();
          const resposta = await consultar(`object/${bucket}`, {
            method: "DELETE",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ prefixes: [chave] }),
          });
          await resposta.body?.cancel();
        } catch {
          throw new StorageIndisponivel();
        }
      },
    };
  } catch {
    throw new StorageIndisponivel();
  }
}
