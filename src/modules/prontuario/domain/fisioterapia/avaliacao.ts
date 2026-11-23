import { z } from "zod";
const texto = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .refine((s) => !/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(s), "Não use caracteres de controle.");
/** EVA não avaliada é uma decisão explícita; nunca é convertida em dor zero. */
export const evaSchema = z.discriminatedUnion("situacao", [
  z.strictObject({ situacao: z.literal("informada"), valor: z.number().int().min(0).max(10) }),
  z.strictObject({
    situacao: z.literal("nao_avaliada"),
    justificativa: texto(500).min(10, "Justifique por que a dor não foi avaliada."),
  }),
]);
/** Rascunho pode estar incompleto. A versão identifica o formato do conteúdo cifrado. */
export const avaliacaoSchema = z
  .strictObject({
    formato: z.literal(1),
    queixaPrincipal: texto(4000),
    historia: texto(4000),
    avaliacaoFuncional: texto(4000),
    objetivos: texto(4000),
    eva: evaSchema.nullable(),
  })
  .refine(
    (d) => new TextEncoder().encode(JSON.stringify(d)).byteLength <= 24_576,
    "Avaliação excede o limite de 24 KiB.",
  );
export const avaliacaoFinalSchema = avaliacaoSchema.superRefine((d, ctx) => {
  for (const campo of ["queixaPrincipal", "historia", "avaliacaoFuncional", "objetivos"] as const)
    if (!d[campo].length)
      ctx.addIssue({
        code: "custom",
        path: [campo],
        message: "Preencha este campo antes de finalizar.",
      });
  if (d.eva === null)
    ctx.addIssue({
      code: "custom",
      path: ["eva"],
      message: "Informe a EVA ou justifique sua ausência antes de finalizar.",
    });
});
export const adendoAvaliacaoSchema = z
  .strictObject({
    formato: z.literal(1),
    texto: texto(8000).min(10, "Descreva a complementação em pelo menos 10 caracteres."),
  })
  .refine(
    (d) => new TextEncoder().encode(JSON.stringify(d)).byteLength <= 24_576,
    "Adendo excede o limite de 24 KiB.",
  );
export type AvaliacaoFisioterapeutica = z.infer<typeof avaliacaoSchema>;
export type AdendoAvaliacao = z.infer<typeof adendoAvaliacaoSchema>;
