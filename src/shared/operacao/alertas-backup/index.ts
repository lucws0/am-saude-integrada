import { z } from "zod";

/** Alerta de falha/atraso de backup: avaliação local, opaca e sem dados sensíveis. */
const contador = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
const evidenciaSchema = z.strictObject({
  evento: z.literal("backup"),
  ambiente: z.literal("ensaio"),
  sucesso: z.boolean(),
  concluidoEm: z.iso.datetime(),
  bytes: contador,
});
const entradaSchema = z.strictObject({
  worker: z.literal("backup"),
  evidencia: z.unknown(),
});

export type RelatorioBackup = {
  worker: "backup" | "desconhecido";
  status: "saudavel" | "ausente" | "atrasado";
  codigo:
    | "ok"
    | "configuracao_invalida"
    | "evidencia_ausente"
    | "evidencia_invalida"
    | "falha_backup"
    | "backup_atrasado";
  saida: 0 | 1 | 2;
};

/**
 * Não autentica ator, não acessa banco/rede e não comprova integridade da cópia.
 * Exige opt-in explícito e evidência válida; falha fecha (código de erro).
 */
export function avaliarAlertaBackup(
  entrada: unknown,
  env: Readonly<Record<string, string | undefined>>,
  agora = new Date(),
): RelatorioBackup {
  let worker: RelatorioBackup["worker"] = "desconhecido";
  const resultado = (
    status: RelatorioBackup["status"],
    codigo: RelatorioBackup["codigo"],
    saida: RelatorioBackup["saida"],
  ): RelatorioBackup => ({ worker, status, codigo, saida });
  try {
    const pedido = entradaSchema.parse(entrada);
    worker = pedido.worker;
    z.literal("true").parse(env.AM_ALERTAS_BACKUP_HABILITADAS);
    z.coerce.number().int().min(60).max(86400).parse(env.AM_BACKUP_INTERVALO_MAXIMO_SEGUNDOS);
    if (!Number.isFinite(agora.getTime())) throw new Error();
  } catch {
    return resultado("ausente", "configuracao_invalida", 1);
  }
  const pedido = entradaSchema.parse(entrada);
  if (pedido.evidencia === null || pedido.evidencia === undefined)
    return resultado("ausente", "evidencia_ausente", 2);
  const validacao = evidenciaSchema.safeParse(pedido.evidencia);
  if (!validacao.success) return resultado("ausente", "evidencia_invalida", 1);
  const e = validacao.data;
  const idade = agora.getTime() - Date.parse(e.concluidoEm);
  if (idade < 0) return resultado("ausente", "evidencia_invalida", 1);
  if (!e.sucesso) return resultado("atrasado", "falha_backup", 2);
  if (e.bytes === 0) return resultado("ausente", "evidencia_invalida", 1);
  const limiteMs = Number(env.AM_BACKUP_INTERVALO_MAXIMO_SEGUNDOS) * 1000;
  if (idade > limiteMs) return resultado("atrasado", "backup_atrasado", 2);
  return resultado("saudavel", "ok", 0);
}

/** Adapter explícito, nunca invocado pelo CLI. Recebe só o relatório reconstruído. */
export async function encaminharAlertaBackup(
  relatorio: RelatorioBackup,
  adapter: { enviar: (r: RelatorioBackup) => Promise<void> },
): Promise<boolean> {
  const r = z
    .strictObject({
      worker: z.enum(["backup", "desconhecido"]),
      status: z.enum(["saudavel", "ausente", "atrasado"]),
      codigo: z.enum([
        "ok",
        "configuracao_invalida",
        "evidencia_ausente",
        "evidencia_invalida",
        "falha_backup",
        "backup_atrasado",
      ]),
      saida: z.union([z.literal(0), z.literal(1), z.literal(2)]),
    })
    .safeParse(relatorio);
  if (!r.success) return false;
  if (r.data.status === "saudavel") return true;
  try {
    await adapter.enviar(r.data);
    return true;
  } catch {
    return false;
  }
}
