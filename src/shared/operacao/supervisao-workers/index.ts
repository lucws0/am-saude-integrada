import { z } from "zod";
import { configuracaoWorkerMensal } from "../../../modules/financeiro/domain/mensalidades/worker";
import { configuracaoWorkerConclusoes } from "../../../modules/financeiro/domain/concluir-sessao/consumidor";

import { configuracaoWorkerAnexos } from "../../../workers/anexos";

export const workers = ["mensalidades", "conclusoes", "anexos"] as const;
const workerSchema = z.enum(workers);
const contador = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
export const evidenciaSchema = z.strictObject({
  worker: workerSchema,
  clinicaId: z.uuid(),
  atorId: z.uuid(),
  heartbeat: z.iso.datetime(),
  falhas: contador,
  retries: contador,
  pendentes: contador,
  leasesExpirados: contador,
  ultimaSaida: z.union([z.literal(0), z.literal(1), z.literal(2)]),
});
export type Evidencia = z.infer<typeof evidenciaSchema>;
const entradaSchema = z.strictObject({
  worker: workerSchema,
  evidencia: z.unknown(),
});
export type Relatorio = {
  worker: (typeof workers)[number] | "desconhecido";
  status: "saudavel" | "ausente" | "atrasado";
  codigo:
    | "ok"
    | "configuracao_invalida"
    | "evidencia_ausente"
    | "evidencia_invalida"
    | "heartbeat_atrasado"
    | "falhas_ou_retries";
  saida: 0 | 1 | 2;
};

/** Somente avaliação local. Não autentica ator nem comprova disponibilidade de dependências. */
export function avaliarSupervisao(
  entrada: unknown,
  env: Record<string, string | undefined>,
  agora = new Date(),
): Relatorio {
  let worker: Relatorio["worker"] = "desconhecido";
  const resultado = (
    status: Relatorio["status"],
    codigo: Relatorio["codigo"],
    saida: Relatorio["saida"],
  ): Relatorio => ({ worker, status, codigo, saida });
  let clinicaId: string;
  let atorId: string;
  let limiteMs: number;
  try {
    const pedido = entradaSchema.parse(entrada);
    worker = pedido.worker;
    if (env.SUPERVISAO_WORKERS_HABILITADA !== "true") throw new Error();
    const margem = z.coerce
      .number()
      .int()
      .min(1)
      .max(3600)
      .parse(env.SUPERVISAO_PROCESSAMENTO_SEGUNDOS);
    const config =
      worker === "mensalidades"
        ? configuracaoWorkerMensal(env)
        : worker === "anexos"
          ? configuracaoWorkerAnexos(env)
          : configuracaoWorkerConclusoes(env);
    clinicaId = config.ator.clinicaId;
    atorId = config.ator.id;
    limiteMs = 2 * config.intervaloMs + margem * 1000;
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
  const idade = agora.getTime() - new Date(e.heartbeat).getTime();
  if (
    e.worker !== worker ||
    e.clinicaId.toLowerCase() !== clinicaId.toLowerCase() ||
    e.atorId.toLowerCase() !== atorId.toLowerCase() ||
    idade < 0
  )
    return resultado("ausente", "evidencia_invalida", 1);
  if (idade > limiteMs) return resultado("atrasado", "heartbeat_atrasado", 2);
  if (e.falhas || e.retries || e.pendentes || e.leasesExpirados || e.ultimaSaida)
    return resultado("atrasado", "falhas_ou_retries", 2);
  return resultado("saudavel", "ok", 0);
}

/** Adapter explícito, nunca invocado pelo CLI. Recebe apenas relatório reconstruído. */
export async function encaminharAlerta(
  relatorio: Relatorio,
  adapter: { enviar: (r: Relatorio) => Promise<void> },
): Promise<boolean> {
  const r = z
    .strictObject({
      worker: z.enum([...workers, "desconhecido"]),
      status: z.enum(["saudavel", "ausente", "atrasado"]),
      codigo: z.enum([
        "ok",
        "configuracao_invalida",
        "evidencia_ausente",
        "evidencia_invalida",
        "heartbeat_atrasado",
        "falhas_ou_retries",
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
