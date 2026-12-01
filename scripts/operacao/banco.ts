import { Client } from "pg";
import { execFile, spawn } from "node:child_process";
import { promisify } from "node:util";
import {
  ambientePostgres,
  conferirProprietario,
  LIMITE_ENSAIO,
  type Configuracao,
} from "./seguranca";
const executar = promisify(execFile);
export async function comBanco<T>(c: Configuracao, acao: (cliente: Client) => Promise<T>) {
  const cliente = new Client({
    connectionString: c.url.href,
    connectionTimeoutMillis: 5000,
    query_timeout: 5000,
  });
  try {
    await cliente.connect();
    // Lock cooperativo serializa estes scripts; o alvo deve estar offline para demais escritores.
    const lock = await cliente.query("SELECT pg_try_advisory_lock(120005,1) AS ok");
    if (!lock.rows[0]?.ok) throw new Error("Operação já em andamento.");
    const r = await cliente.query(
      "SELECT current_database() nome, current_user usuario, pg_get_userbyid(datdba) proprietario, shobj_description(oid,'pg_database') marcador FROM pg_database WHERE datname=current_database()",
    );
    conferirProprietario(c, r.rows[0]);
    const role = await cliente.query(
      "SELECT rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb AS privilegiada FROM pg_roles WHERE rolname=current_user",
    );
    if (role.rows[0]?.privilegiada !== false)
      throw new Error("Ensaio exige papel sem privilégios administrativos.");
    return await acao(cliente);
  } finally {
    await cliente.end();
  }
}
export async function alvoVazio(cliente: Client) {
  const r = await cliente.query(`SELECT
    (SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname NOT IN ('pg_catalog','information_schema') AND n.nspname NOT LIKE 'pg_toast%' AND c.relkind IN ('r','p','v','m','S','f')) +
    (SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname NOT IN ('pg_catalog','information_schema')) +
    (SELECT count(*) FROM pg_namespace WHERE nspname NOT IN ('public','pg_catalog','information_schema') AND nspname NOT LIKE 'pg_toast%' AND nspname NOT LIKE 'pg_temp%') AS objetos`);
  if (Number(r.rows[0]?.objetos) !== 0) throw new Error("Restauração exige banco vazio.");
}
export async function obterDump(c: Configuracao) {
  const { stdout } = await executar(
    "pg_dump",
    ["--format=custom", "--no-owner", "--no-privileges", "--no-comments", "--no-security-labels"],
    { env: ambientePostgres(c), encoding: "buffer", maxBuffer: LIMITE_ENSAIO, timeout: 120000 },
  );
  if (stdout.subarray(0, 5).toString() !== "PGDMP") throw new Error("Dump inválido.");
  return stdout;
}
export async function restaurarDump(c: Configuracao, dump: Buffer) {
  await new Promise<void>((resolve, reject) => {
    const filho = spawn(
      "pg_restore",
      [
        "--dbname",
        c.config.banco,
        "--single-transaction",
        "--exit-on-error",
        "--no-owner",
        "--no-privileges",
        "--no-comments",
        "--no-security-labels",
      ],
      { env: ambientePostgres(c), stdio: ["pipe", "ignore", "ignore"] },
    );
    const timer = setTimeout(() => {
      filho.kill("SIGKILL");
      reject(new Error("Tempo excedido."));
    }, 120000);
    filho.once("error", () => {
      clearTimeout(timer);
      reject(new Error("Restore indisponível."));
    });
    filho.once("close", (codigo) => {
      clearTimeout(timer);
      if (codigo === 0) resolve();
      else reject(new Error("Restore recusado."));
    });
    filho.stdin.on("error", () => {
      /* Saída do processo determina sucesso; não imprimir stderr/SQL. */
    });
    filho.stdin.end(dump);
  });
}
