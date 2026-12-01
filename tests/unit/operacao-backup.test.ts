import { randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, writeFile, chmod, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import {
  prepararConfiguracao,
  conferirProprietario,
  ambientePostgres,
  cifrarDump,
  abrirDump,
  lerConfiguracao,
} from "../../scripts/operacao/seguranca";
const entrada = {
  formato: 1,
  ambiente: "ensaio",
  dados: "sinteticos",
  ambienteId: randomUUID(),
  banco: "am_ops_111111111111111111111111",
  proprietario: "am_ops_teste",
  urlEnv: "AM_OPS_ORIGEM_URL",
};
const env = {
  AM_OPS_OPT_IN: `ensaio:${entrada.ambienteId}`,
  AM_OPS_OWNER_TOKEN: randomBytes(32).toString("hex"),
  AM_OPS_BACKUP_KEY: randomBytes(32).toString("base64"),
  AM_OPS_ORIGEM_URL: `postgresql://am_ops_teste:senha-ficticia@127.0.0.1:5432/${entrada.banco}`,
};
const origem = () => prepararConfiguracao(entrada, env);
const destino = () =>
  prepararConfiguracao(
    { ...entrada, banco: "am_ops_222222222222222222222222" },
    {
      ...env,
      AM_OPS_ORIGEM_URL:
        "postgresql://am_ops_teste:senha-ficticia@127.0.0.1:5432/am_ops_222222222222222222222222",
    },
  );
it("proíbe produção, dados reais, campos extras e nomes fora do namespace de ensaio", () => {
  for (const extra of [
    { ambiente: "producao" },
    { dados: "reais" },
    { banco: "clinica" },
    { confirmar: true },
  ])
    expect(() => prepararConfiguracao({ ...entrada, ...extra }, env)).toThrow();
});
it("exige opt-in por ambiente, token e chave canônica de 32 bytes", () => {
  for (const extra of [
    { AM_OPS_OPT_IN: "true" },
    { AM_OPS_OWNER_TOKEN: "" },
    { AM_OPS_BACKUP_KEY: "curta" },
  ])
    expect(() => prepararConfiguracao(entrada, { ...env, ...extra })).toThrow();
});
it.each([
  "postgresql://am_ops_teste:x@externo.example/am_ops_111111111111111111111111",
  "postgresql://outro:x@localhost/am_ops_111111111111111111111111",
  "postgresql://am_ops_teste:x@localhost/real",
  "postgresql://am_ops_teste:x@localhost/am_ops_111111111111111111111111?options=x",
])("recusa URL não correspondente: %s", (url) => {
  expect(() => prepararConfiguracao(entrada, { ...env, AM_OPS_ORIGEM_URL: url })).toThrow();
});
it("checa proprietário, usuário atual, nome e token do marcador", () => {
  const c = origem(),
    linha = {
      nome: c.config.banco,
      proprietario: c.config.proprietario,
      usuario: c.config.proprietario,
      marcador: c.marcador,
    };
  expect(() => conferirProprietario(c, linha)).not.toThrow();
  for (const extra of [
    { nome: "outro" },
    { usuario: "admin" },
    { proprietario: "outro" },
    { marcador: "sem-token" },
  ])
    expect(() => conferirProprietario(c, { ...linha, ...extra })).toThrow();
});
it("env do subprocesso não herda opções, serviços nem outros segredos", () => {
  const e = ambientePostgres(origem());
  expect(e.PGDATABASE).toBe(entrada.banco);
  expect(e.PGPASSWORD).toBe("senha-ficticia");
  expect(e.DATABASE_URL).toBeUndefined();
  expect(e.PGSERVICE).toBeUndefined();
  expect(e.PGOPTIONS).toBeUndefined();
  expect(e.PGPASSFILE).toBe("/dev/null");
});
it("roundtrip autenticado só restaura em outro banco do mesmo ensaio", () => {
  const texto = Buffer.from("PGDMPfixture-sintetica"),
    cifra = cifrarDump(texto, origem());
  expect(cifra.includes(texto)).toBe(false);
  expect(abrirDump(cifra, destino()).conteudo).toEqual(texto);
  expect(() => abrirDump(cifra, origem())).toThrow();
});
it("nonce aleatório gera arquivos diferentes sem perder conteúdo", () => {
  const texto = Buffer.from("PGDMPfixture");
  expect(cifrarDump(texto, origem()).equals(cifrarDump(texto, origem()))).toBe(false);
});
it("adulteração de cifra/tag e chave incorreta falham antes de fornecer dump", () => {
  const c = cifrarDump(Buffer.from("PGDMPfixture"), origem());
  for (const pos of [c.length - 1, c.length - 18]) {
    const adulterado = Buffer.from(c);
    adulterado[pos] ^= 1;
    expect(() => abrirDump(adulterado, destino())).toThrow();
  }
  expect(() => abrirDump(c, { ...destino(), chave: randomBytes(32) })).toThrow();
});
it("não aceita dump vazio, arquivo truncado, magic inválida ou restore de formato comum", () => {
  expect(() => cifrarDump(Buffer.alloc(0), origem())).toThrow();
  expect(() => abrirDump(Buffer.from("qualquer"), destino())).toThrow();
  expect(() => abrirDump(cifrarDump(Buffer.from("SQL arbitrario"), origem()), destino())).toThrow();
});
it("configuração precisa ser privada e do operador", async () => {
  const dir = await mkdtemp(join(tmpdir(), "am-ops-unit-"));
  try {
    const arquivo = join(dir, "config.json");
    await writeFile(arquivo, JSON.stringify(entrada), { mode: 0o600 });
    expect((await lerConfiguracao(arquivo, env)).config).toEqual(entrada);
    await chmod(arquivo, 0o644);
    await expect(lerConfiguracao(arquivo, env)).rejects.toThrow();
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
