import { randomUUID } from "node:crypto";
import { mkdtemp, mkdir, rm, writeFile, readFile, chmod, symlink } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { afterEach, beforeEach, expect, it } from "vitest";
import { guardarTrilhaContatos } from "../../scripts/operacao/trilha-contatos";
import {
  conferirPastaTrilhas,
  inventariarPastaTrilhas,
} from "../../scripts/operacao/inventario-trilhas";
import {
  conferirInventarioTrilhas,
  criarInventarioTrilhas,
  entradaInventarioTrilha,
  hashInventarioTrilhas,
} from "../../src/shared/operacao/inventario-trilhas";
let raiz: string, pasta: string, arquivo: string;
const trilha = () => ({
  formato: 1 as const,
  artefatoId: randomUUID(),
  solicitacaoOrigemId: randomUUID(),
  envelope: "cifra-ficticia-somente-para-conferencia-de-inventario",
});
beforeEach(async () => {
  raiz = await mkdtemp(join(tmpdir(), "am-inventario-trilhas-"));
  pasta = join(raiz, "trilhas");
  arquivo = join(raiz, "inventario.json");
  await mkdir(pasta, { mode: 0o700 });
});
afterEach(async () => {
  await rm(raiz, { recursive: true, force: true });
});
async function preparar() {
  const a = trilha(),
    b = trilha();
  await guardarTrilhaContatos(join(pasta, `${a.artefatoId}.json`), a);
  await guardarTrilhaContatos(join(pasta, `${b.artefatoId}.json`), b);
  return { a, b, ...(await inventariarPastaTrilhas(pasta, arquivo)) };
}
it("confere conjunto privado e recusa sobrescrever o inventário", async () => {
  const c = await preparar();
  expect(await conferirPastaTrilhas(pasta, arquivo, c.hashEsperado)).toMatchObject({
    conferido: true,
    arquivos: 2,
  });
  await expect(inventariarPastaTrilhas(pasta, arquivo)).rejects.toThrow();
  await expect(conferirPastaTrilhas(pasta, arquivo, "0".repeat(64))).rejects.toThrow();
});
it("detecta ausência, excesso e alteração sem gerar novo checkpoint", async () => {
  const c = await preparar(),
    alvo = join(pasta, `${c.a.artefatoId}.json`);
  const original = await readFile(alvo);
  await rm(alvo);
  await expect(conferirPastaTrilhas(pasta, arquivo, c.hashEsperado)).rejects.toThrow();
  await writeFile(alvo, original, { mode: 0o600 });
  const extra = trilha(),
    caminhoExtra = join(pasta, `${extra.artefatoId}.json`);
  await guardarTrilhaContatos(caminhoExtra, extra);
  await expect(conferirPastaTrilhas(pasta, arquivo, c.hashEsperado)).rejects.toThrow();
  await rm(caminhoExtra);
  await writeFile(alvo, JSON.stringify({ ...c.a, envelope: "cifra-alterada" }));
  await expect(conferirPastaTrilhas(pasta, arquivo, c.hashEsperado)).rejects.toThrow();
});
it("recusa manifestos alterados e checkpoint antigo para outro conjunto", async () => {
  const c = await preparar();
  const original = JSON.parse(await readFile(arquivo, "utf8"));
  await writeFile(arquivo, JSON.stringify({ ...original, arquivos: original.arquivos.slice(1) }));
  await expect(conferirPastaTrilhas(pasta, arquivo, c.hashEsperado)).rejects.toThrow();
  const a = trilha(),
    e = entradaInventarioTrilha(`${a.artefatoId}.json`, a);
  const outro = criarInventarioTrilhas([e]);
  expect(() => conferirInventarioTrilhas(outro, c.hashEsperado, [e])).toThrow();
});
it("recusa duplicatas, nomes divergentes, travessia de caminho e lote vazio", () => {
  const t = trilha(),
    e = entradaInventarioTrilha(`${t.artefatoId}.json`, t);
  expect(() => criarInventarioTrilhas([e, e])).toThrow();
  expect(() => criarInventarioTrilhas([])).toThrow();
  expect(() => entradaInventarioTrilha("../fora.json", t)).toThrow();
  expect(() => entradaInventarioTrilha(`${randomUUID()}.json`, t)).toThrow();
  const inv = criarInventarioTrilhas([e]);
  expect(() => conferirInventarioTrilhas(inv, hashInventarioTrilhas(inv), [e, e])).toThrow();
});
it("recusa symlink e permissões públicas no inventário ou nas trilhas", async () => {
  const c = await preparar(),
    alvo = join(pasta, `${c.a.artefatoId}.json`);
  await chmod(arquivo, 0o644);
  await expect(conferirPastaTrilhas(pasta, arquivo, c.hashEsperado)).rejects.toThrow();
  await chmod(arquivo, 0o600);
  const link = join(raiz, "atalho.json");
  await symlink(arquivo, link);
  await expect(conferirPastaTrilhas(pasta, link, c.hashEsperado)).rejects.toThrow();
  await rm(alvo);
  await symlink(arquivo, alvo);
  await expect(conferirPastaTrilhas(pasta, arquivo, c.hashEsperado)).rejects.toThrow();
});
