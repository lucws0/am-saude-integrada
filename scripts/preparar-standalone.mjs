import { cp, readdir, unlink } from "node:fs/promises";

const base = new URL(
  process.env.AM_NEXT_ISOLADO === "true" ? "../.local/next-verificacao/" : "../.next/",
  import.meta.url,
);
const pasta = new URL("standalone/", base);
await cp(new URL("../public/", import.meta.url), new URL("public/", pasta), { recursive: true });
await cp(
  new URL("static/", base),
  new URL(
    process.env.AM_NEXT_ISOLADO === "true" ? ".local/next-verificacao/static/" : ".next/static/",
    pasta,
  ),
  {
    recursive: true,
  },
);
// O ambiente é injetado em execução; arquivos locais não compõem o artefato distribuível.
for (const arquivo of await readdir(pasta)) {
  if (arquivo === ".env" || arquivo.startsWith(".env.")) await unlink(new URL(arquivo, pasta));
}
console.info("Artefato standalone preparado com recursos estáticos e sem arquivos .env.");
