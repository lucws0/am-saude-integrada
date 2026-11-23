import { z } from "zod";
import { emitirAvulsaSchema } from "./emissao-avulsa";
export const consumirConclusaoSchema = z
  .strictObject({
    eventoId: z.uuid().transform((v) => v.toLowerCase()),
    resolucao: z
      .discriminatedUnion("tipo", [
        z.strictObject({ tipo: z.literal("reconhecer") }),
        z.strictObject({ tipo: z.literal("mensalidade") }),
        z.strictObject({
          tipo: z.literal("automacao_avulsa"),
          resolverMensalidades: z.boolean().default(false),
        }),
        z.strictObject({ tipo: z.literal("emitir_avulsa"), pedido: emitirAvulsaSchema }),
      ])
      .default({ tipo: "reconhecer" }),
  })
  .superRefine((d, c) => {
    if (d.resolucao.tipo === "emitir_avulsa" && d.resolucao.pedido.eventoId !== d.eventoId)
      c.addIssue({
        code: "custom",
        path: ["resolucao", "pedido", "eventoId"],
        message: "A emissão deve corresponder ao evento processado.",
      });
  });
export const codigosProcessamentoConclusao = [
  "cobertura_pendente",
  "compensacao_pendente",
  "contexto_divergente",
  "auditoria_indisponivel",
  "concorrencia",
  "operacao_indisponivel",
] as const;
export type CodigoProcessamentoConclusao = (typeof codigosProcessamentoConclusao)[number];
export const resultadoConclusaoSchema = z.enum([
  "evento_superado",
  "coberto_por_pacote",
  "coberto_por_mensalidade",
  "coberto_por_avulsa",
  "compensacao_pacote_registrada",
  "compensacao_mensal_registrada",
  "compensacao_avulsa_registrada",
]);
export function configuracaoWorkerConclusoes(
  env: Record<string, string | undefined>,
  opcoes: unknown = {},
) {
  const optIn = z.strictObject({ emitirAvulsas: z.boolean().default(false) }).parse(opcoes);
  const d = z
    .object({
      CONCLUSOES_WORKER_HABILITADO: z.literal("true"),
      CONCLUSOES_WORKER_CLINICA_ID: z.uuid(),
      CONCLUSOES_WORKER_USUARIO_ID: z.uuid(),
      CONCLUSOES_WORKER_MENSALIDADES: z.enum(["true", "false"]).default("false"),
      CONCLUSOES_WORKER_EVENTOS: z.coerce.number().int().min(1).max(20).default(20),
      CONCLUSOES_WORKER_INTERVALO_SEGUNDOS: z.coerce.number().int().min(60).max(3600).default(60),
    })
    .parse(env);
  return {
    ator: {
      id: d.CONCLUSOES_WORKER_USUARIO_ID.toLowerCase(),
      clinicaId: d.CONCLUSOES_WORKER_CLINICA_ID.toLowerCase(),
    },
    resolverMensalidades: d.CONCLUSOES_WORKER_MENSALIDADES === "true",
    emitirAvulsas: optIn.emitirAvulsas,
    limiteEventos: d.CONCLUSOES_WORKER_EVENTOS,
    intervaloMs: d.CONCLUSOES_WORKER_INTERVALO_SEGUNDOS * 1000,
  };
}
