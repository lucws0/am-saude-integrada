import { pathToFileURL } from "node:url";

/** Consulta somente metadados do bucket; nunca lê arquivos clínicos. */
export async function verificarStorage(ambiente = process.env, requisitar = fetch) {
  const falha = (motivo) => ({ sucesso: false, motivo });
  let url;
  const bucket = ambiente.SUPABASE_STORAGE_BUCKET;
  const chave = ambiente.SUPABASE_STORAGE_MONITOR_KEY;
  try {
    url = new URL(ambiente.SUPABASE_URL);
    if (
      url.protocol !== "https:" ||
      !/^[a-z0-9]+\.supabase\.co$/.test(url.hostname) ||
      url.username ||
      url.password ||
      url.port ||
      url.search ||
      url.hash ||
      url.pathname !== "/" ||
      !bucket ||
      !/^[a-z0-9][a-z0-9_-]{0,62}$/.test(bucket) ||
      !chave ||
      chave.trim() !== chave ||
      /[\r\n]/.test(chave)
    )
      return falha("configuracao_invalida");
  } catch {
    return falha("configuracao_invalida");
  }
  try {
    const headers = { apikey: chave };
    // Chaves legadas service_role são JWT; novas secret keys usam apikey.
    if (!chave.startsWith("sb_secret_")) headers.Authorization = `Bearer ${chave}`;
    const resposta = await requisitar(new URL(`/storage/v1/bucket/${bucket}`, url), {
      headers,
      redirect: "error",
      signal: AbortSignal.timeout(15_000),
    });
    if (!resposta.ok) return falha("storage_indisponivel");
    const dados = await resposta.json();
    if (dados?.id !== bucket || dados?.public !== false) return falha("privacidade_nao_confirmada");
    return { sucesso: true, motivo: "bucket_privado_acessivel" };
  } catch {
    // Não emitir erros do provedor: podem conter credenciais ou metadados.
    return falha("falha_consulta");
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const resultado = await verificarStorage();
  console.log(JSON.stringify({ ...resultado, verificadoEm: new Date().toISOString() }));
  process.exitCode = resultado.sucesso ? 0 : 1;
}
