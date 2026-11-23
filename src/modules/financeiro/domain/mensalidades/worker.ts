import { z } from "zod";
export const loteWorkerMensalSchema = z.strictObject({
  limiteMeses: z.number().int().min(1).max(12).default(12),
});
export const codigoFalhaMensalSchema = z.enum([
  "auditoria_indisponivel",
  "contexto_indisponivel",
  "concorrencia",
  "operacao_indisponivel",
]);
export type CodigoFalhaMensal = z.infer<typeof codigoFalhaMensalSchema>;
/** Backoff de 1 minuto até 6 horas; contador saturado impede overflow. */
export function planejarNovaTentativa(falhasAnteriores: number, agora: Date) {
  z.number().int().min(0).max(20).parse(falhasAnteriores);
  z.date().parse(agora);
  const falhasConsecutivas = Math.min(20, falhasAnteriores + 1);
  return {
    falhasConsecutivas,
    tentarApos: new Date(
      agora.getTime() + Math.min(6 * 3600000, 60000 * 2 ** (falhasConsecutivas - 1)),
    ),
  };
}
export function configuracaoWorkerMensal(env: Record<string, string | undefined>) {
  const d = z
    .object({
      MENSALIDADES_WORKER_HABILITADO: z.literal("true"),
      MENSALIDADES_WORKER_CLINICA_ID: z.uuid(),
      MENSALIDADES_WORKER_USUARIO_ID: z.uuid(),
      MENSALIDADES_WORKER_MESES: z.coerce.number().int().min(1).max(12).default(12),
      MENSALIDADES_WORKER_CONTRATOS: z.coerce.number().int().min(1).max(20).default(20),
      MENSALIDADES_WORKER_INTERVALO_SEGUNDOS: z.coerce.number().int().min(60).max(3600).default(60),
    })
    .parse(env);
  return {
    ator: { id: d.MENSALIDADES_WORKER_USUARIO_ID, clinicaId: d.MENSALIDADES_WORKER_CLINICA_ID },
    limiteMeses: d.MENSALIDADES_WORKER_MESES,
    limiteContratos: d.MENSALIDADES_WORKER_CONTRATOS,
    intervaloMs: d.MENSALIDADES_WORKER_INTERVALO_SEGUNDOS * 1000,
  };
}
