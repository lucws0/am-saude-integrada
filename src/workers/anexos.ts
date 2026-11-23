import { z } from "zod";

export function configuracaoWorkerAnexos(env: Record<string, string | undefined>) {
  const d = z
    .object({
      ANEXOS_WORKER_HABILITADO: z.literal("true"),
      ANEXOS_WORKER_CLINICA_ID: z.uuid(),
      ANEXOS_WORKER_USUARIO_ID: z.uuid(),
      ANEXOS_WORKER_LOTE: z.coerce.number().int().min(1).max(20).default(20),
      ANEXOS_WORKER_INTERVALO_SEGUNDOS: z.coerce.number().int().min(1).max(3600).default(60),
    })
    .parse(env);
  return {
    ator: {
      id: d.ANEXOS_WORKER_USUARIO_ID.toLowerCase(),
      clinicaId: d.ANEXOS_WORKER_CLINICA_ID.toLowerCase(),
    },
    limiteAnexos: d.ANEXOS_WORKER_LOTE,
    intervaloMs: d.ANEXOS_WORKER_INTERVALO_SEGUNDOS * 1000,
  };
}

export type ResultadoVarredura = {
  id: string;
  estado: "disponivel" | "rejeitado" | "quarentena" | "erro";
} | null;

export type ResumoCicloAnexos = Awaited<ReturnType<typeof executarCicloAnexos>>;

/** Resumo de ciclo concluído, não inventário da fila persistida. Nunca inclui IDs. */
export async function executarCicloAnexos(
  config: ReturnType<typeof configuracaoWorkerAnexos>,
  processar: () => Promise<ResultadoVarredura>,
  continuar: () => boolean = () => true,
) {
  const resumo = {
    evento: "worker_anexos" as const,
    instante: "",
    processados: 0,
    liberados: 0,
    rejeitados: 0,
    falhas: 0,
    retries: 0,
    pendentes: 0,
  };
  for (let n = 0; n < config.limiteAnexos && continuar(); n++) {
    const r = await processar();
    if (!r) break;
    resumo.processados++;
    if (r.estado === "disponivel") resumo.liberados++;
    else if (r.estado === "rejeitado") resumo.rejeitados++;
    else {
      resumo.falhas++;
      if (r.estado === "quarentena") {
        resumo.retries++;
        resumo.pendentes++;
      }
    }
  }
  resumo.instante = new Date().toISOString();
  return resumo;
}
