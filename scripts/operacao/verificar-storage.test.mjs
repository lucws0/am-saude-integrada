import { test } from "node:test";
import assert from "node:assert/strict";
import { verificarStorage } from "./verificar-storage.mjs";
const env = {
  SUPABASE_URL: "https://projetoteste.supabase.co",
  SUPABASE_STORAGE_BUCKET: "anexos",
  SUPABASE_STORAGE_MONITOR_KEY: "sb_secret_ficticio",
};
test("confirma bucket privado sem ler objetos e impede redirects", async () => {
  const r = await verificarStorage(env, async (url, opcoes) => {
    assert.equal(url.pathname, "/storage/v1/bucket/anexos");
    assert.equal(opcoes.redirect, "error");
    assert.equal(opcoes.headers.Authorization, undefined);
    assert.equal(opcoes.headers.apikey, env.SUPABASE_STORAGE_MONITOR_KEY);
    assert.ok(opcoes.signal instanceof AbortSignal);
    return Response.json({ id: "anexos", public: false });
  });
  assert.equal(r.sucesso, true);
});
test("recusa público, resposta incompleta e outro bucket", async () => {
  for (const dados of [
    { id: "anexos", public: true },
    { id: "anexos" },
    { id: "outro", public: false },
  ]) {
    assert.equal((await verificarStorage(env, async () => Response.json(dados))).sucesso, false);
  }
});
test("configuração inválida não envia credenciais", async () => {
  for (const url of [
    "http://projetoteste.supabase.co",
    "https://supabase.co.evil.com",
    "https://projetoteste.supabase.co/?token=x",
  ]) {
    const r = await verificarStorage({ ...env, SUPABASE_URL: url }, () =>
      assert.fail("não deve consultar"),
    );
    assert.equal(r.motivo, "configuracao_invalida");
  }
  assert.equal((await verificarStorage({})).sucesso, false);
});
test("falhas HTTP, rede e JSON são opacas", async () => {
  for (const consultar of [
    async () => new Response("segredo", { status: 403 }),
    async () => {
      throw new Error("segredo");
    },
    async () => new Response("segredo"),
  ]) {
    const r = await verificarStorage(env, consultar);
    assert.equal(r.sucesso, false);
    assert.equal(JSON.stringify(r).includes("segredo"), false);
  }
});
test("suporta autenticação JWT legada", async () => {
  await verificarStorage(
    { ...env, SUPABASE_STORAGE_MONITOR_KEY: "jwt-ficticio" },
    async (_, opcoes) => {
      assert.equal(opcoes.headers.Authorization, "Bearer jwt-ficticio");
      return Response.json({ id: "anexos", public: false });
    },
  );
});
