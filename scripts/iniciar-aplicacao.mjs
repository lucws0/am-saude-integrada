import { access } from "node:fs/promises";

const servidor = new URL(
  process.env.AM_NEXT_ISOLADO === "true"
    ? "../.local/next-verificacao/standalone/server.js"
    : "../.next/standalone/server.js",
  import.meta.url,
);
try {
  await access(servidor);
} catch {
  console.error("Execute npm run build antes de iniciar a aplicação compilada.");
  process.exitCode = 1;
}
if (!process.exitCode) {
  // HOSTNAME é a configuração esperada pelo servidor standalone do Next.js.
  process.env.HOSTNAME = process.env.AM_WEB_HOST ?? "127.0.0.1";
  await import(servidor.href);
}
