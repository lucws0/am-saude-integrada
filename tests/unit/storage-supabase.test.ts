import { describe, expect, it, vi } from "vitest";
import { criarStorageSupabase } from "../../src/shared/storage/supabase";
import { criarStoragePrivado } from "../../src/shared/storage/provedor";
const env: NodeJS.ProcessEnv = {
  NODE_ENV: "test",
  SUPABASE_URL: "https://projetoteste.supabase.co",
  SUPABASE_STORAGE_BUCKET: "anexos",
  SUPABASE_STORAGE_SECRET_KEY: "sb_secret_ficticio",
};
const chave = `privado/${"a".repeat(36)}/${"b".repeat(36)}`;
const privado = () => Response.json({ id: "anexos", public: false });
function mock() {
  return vi.fn<typeof fetch>().mockImplementation(async () => privado());
}
describe("storage Supabase", () => {
  it("recusa origem insegura e provedor desconhecido antes do acesso", async () => {
    const f = mock();
    for (const url of [
      "http://projetoteste.supabase.co",
      "https://projetoteste.supabase.co.evil.com",
      "https://projetoteste.supabase.co?x=1",
    ]) {
      await expect(criarStorageSupabase({ ...env, SUPABASE_URL: url }, f)).rejects.toThrow(
        "Storage privado indisponível",
      );
    }
    expect(f).not.toHaveBeenCalled();
    await expect(
      criarStoragePrivado({ NODE_ENV: "test", STORAGE_PROVIDER: "invalido" }),
    ).rejects.toThrow();
  });
  it("nega bucket público, desconhecido ou sem evidência de privacidade", async () => {
    for (const dados of [
      { id: "anexos", public: true },
      { id: "outro", public: false },
      { id: "anexos" },
    ]) {
      await expect(
        criarStorageSupabase(env, vi.fn<typeof fetch>().mockResolvedValue(Response.json(dados))),
      ).rejects.toThrow();
    }
  });
  it("grava envelope sem sobrescrever, sem cache e sem seguir redirects", async () => {
    const f = mock(),
      storage = await criarStorageSupabase(env, f);
    await storage.gravar(chave, Buffer.from("envelope-cifrado"));
    const [url, opcoes] = f.mock.calls.at(-1)!;
    expect(String(url)).toContain(`/object/anexos/${chave}`);
    expect(opcoes).toMatchObject({
      method: "POST",
      redirect: "error",
      cache: "no-store",
      headers: { "x-upsert": "false", apikey: env.SUPABASE_STORAGE_SECRET_KEY },
    });
    expect(Buffer.from(opcoes!.body as Uint8Array).toString()).toBe("envelope-cifrado");
  });
  it("recusa caminhos fora do namespace e objetos acima do limite antes do I/O", async () => {
    const f = mock(),
      s = await criarStorageSupabase(env, f);
    f.mockClear();
    await expect(s.ler("../segredo")).rejects.toThrow();
    await expect(s.remover("privado/")).rejects.toThrow();
    await expect(s.gravar(chave, Buffer.alloc(15 * 1024 * 1024 + 1))).rejects.toThrow();
    expect(f).not.toHaveBeenCalled();
  });
  it("reconfere privacidade após criar adapter e antes de acessar objeto", async () => {
    const f = mock(),
      s = await criarStorageSupabase(env, f);
    f.mockResolvedValueOnce(Response.json({ id: "anexos", public: true }));
    await expect(s.ler(chave)).rejects.toThrow();
    expect(f).toHaveBeenCalledTimes(2);
  });
  it("lê stream autenticado sem exigir content-length", async () => {
    const f = mock(),
      s = await criarStorageSupabase(env, f);
    f.mockResolvedValueOnce(privado()).mockResolvedValueOnce(new Response("cifrado"));
    expect((await s.ler(chave)).toString()).toBe("cifrado");
    expect(String(f.mock.calls.at(-1)![0])).toContain("/object/authenticated/");
  });
  it("limita leitura mesmo quando servidor omite tamanho e cancela stream", async () => {
    const cancelar = vi.fn();
    let enviado = false;
    const corpo = new ReadableStream<Uint8Array>({
      pull(c) {
        if (!enviado) {
          enviado = true;
          c.enqueue(new Uint8Array(15 * 1024 * 1024 + 1));
        }
      },
      cancel: cancelar,
    });
    const f = mock(),
      s = await criarStorageSupabase(env, f);
    f.mockResolvedValueOnce(privado()).mockResolvedValueOnce(new Response(corpo));
    await expect(s.ler(chave)).rejects.toThrow();
    expect(cancelar).toHaveBeenCalled();
  });
  it("remoção envia somente a chave solicitada e aceita lista vazia", async () => {
    const f = mock(),
      s = await criarStorageSupabase(env, f);
    f.mockResolvedValueOnce(privado()).mockResolvedValueOnce(Response.json([]));
    await s.remover(chave);
    expect(f.mock.calls.at(-1)![1]).toMatchObject({
      method: "DELETE",
      body: JSON.stringify({ prefixes: [chave] }),
    });
  });
  it("oculta falhas HTTP e credenciais", async () => {
    const f = mock(),
      s = await criarStorageSupabase(env, f);
    f.mockResolvedValueOnce(privado()).mockResolvedValueOnce(
      new Response(env.SUPABASE_STORAGE_SECRET_KEY, { status: 403 }),
    );
    await expect(s.ler(chave)).rejects.toThrow(/^Storage privado indisponível\.$/);
  });
});
