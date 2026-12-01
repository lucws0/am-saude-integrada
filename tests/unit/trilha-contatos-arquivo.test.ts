import { mkdtemp, rm, stat, chmod, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, expect, it } from "vitest";
import { guardarTrilhaContatos, lerTrilhaContatos } from "../../scripts/operacao/trilha-contatos";
let pasta: string;
const trilha = () => ({
  formato: 1,
  solicitacaoOrigemId: randomUUID(),
  artefatoId: randomUUID(),
  envelope: "envelope-ficticio-apenas-para-teste-de-arquivo",
});
beforeEach(async () => {
  pasta = await mkdtemp(join(tmpdir(), "am-trilha-contatos-"));
});
afterEach(async () => {
  await rm(pasta, { recursive: true, force: true });
});
it("grava com modo privado, relê e recusa sobrescrita", async () => {
  const arquivo = join(pasta, "trilha.json"),
    t = trilha();
  await guardarTrilhaContatos(arquivo, t);
  expect((await stat(arquivo)).mode & 0o777).toBe(0o600);
  expect(await lerTrilhaContatos(arquivo)).toEqual(t);
  await expect(guardarTrilhaContatos(arquivo, trilha())).rejects.toThrow();
  expect(await lerTrilhaContatos(arquivo)).toEqual(t);
});
it("recusa symlink, arquivo público, diretório público e excesso de tamanho", async () => {
  const arquivo = join(pasta, "trilha.json"),
    link = join(pasta, "link.json");
  await guardarTrilhaContatos(arquivo, trilha());
  await symlink(arquivo, link);
  await expect(lerTrilhaContatos(link)).rejects.toThrow();
  await expect(guardarTrilhaContatos(link, trilha())).rejects.toThrow();
  await chmod(arquivo, 0o644);
  await expect(lerTrilhaContatos(arquivo)).rejects.toThrow();
  await chmod(arquivo, 0o600);
  await writeFile(arquivo, "x".repeat(8193));
  await expect(lerTrilhaContatos(arquivo)).rejects.toThrow();
  await chmod(pasta, 0o755);
  await expect(guardarTrilhaContatos(join(pasta, "novo.json"), trilha())).rejects.toThrow();
});
