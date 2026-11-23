import { z } from "zod";
import { dataValida } from "../../../pacientes/domain/datas";
import {
  evaSchema,
  avaliacaoSchema,
  avaliacaoFinalSchema,
  adendoAvaliacaoSchema,
} from "./avaliacao";
export const tiposRegistroFisio = [
  "avaliacao",
  "evolucao",
  "plano",
  "exercicios",
  "adendo",
] as const;
export type TipoRegistroFisio = (typeof tiposRegistroFisio)[number];
const texto = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .refine((s) => !/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(s), "Não use caracteres de controle.");
const data = z.string().refine((s) => s === "" || dataValida(s), "Informe uma data válida.");
export const vigenciaSchema = z
  .strictObject({ inicio: data, fim: data })
  .refine((d) => !d.inicio || !d.fim || d.fim >= d.inicio, {
    path: ["fim"],
    message: "O fim da vigência deve ser igual ou posterior ao início.",
  });
const limite = <T extends z.ZodType>(schema: T) =>
  schema.refine(
    (d) => new TextEncoder().encode(JSON.stringify(d)).byteLength <= 24576,
    "Conteúdo excede o limite de 24 KiB.",
  );
export const evolucaoSchema = limite(
  z.strictObject({
    formato: z.literal(1),
    descricao: texto(4000),
    conduta: texto(4000),
    resposta: texto(4000),
    eva: evaSchema.nullable(),
  }),
);
export const planoSchema = limite(
  z.strictObject({
    formato: z.literal(1),
    objetivos: texto(4000),
    orientacao: texto(4000),
    frequencia: texto(200),
    vigencia: vigenciaSchema,
  }),
);
export const exercicioSchema = z.strictObject({
  nome: texto(120),
  orientacao: texto(2000),
  frequencia: texto(200),
  vigencia: vigenciaSchema,
});
export const exerciciosSchema = limite(
  z.strictObject({ formato: z.literal(1), exercicios: z.array(exercicioSchema).max(20) }),
);
const completo = (ctx: z.RefinementCtx, s: string, path: PropertyKey[]) => {
  if (!s)
    ctx.addIssue({ code: "custom", path, message: "Preencha este campo antes de finalizar." });
};
export const evolucaoFinalSchema = evolucaoSchema.superRefine((d, c) => {
  for (const k of ["descricao", "conduta", "resposta"] as const) completo(c, d[k], [k]);
  if (d.eva === null)
    c.addIssue({
      code: "custom",
      path: ["eva"],
      message: "Informe a EVA ou justifique sua ausência.",
    });
});
export const planoFinalSchema = planoSchema.superRefine((d, c) => {
  for (const k of ["objetivos", "orientacao", "frequencia"] as const) completo(c, d[k], [k]);
  for (const k of ["inicio", "fim"] as const) completo(c, d.vigencia[k], ["vigencia", k]);
});
export const exerciciosFinalSchema = exerciciosSchema.superRefine((d, c) => {
  if (!d.exercicios.length)
    c.addIssue({ code: "custom", path: ["exercicios"], message: "Inclua ao menos um exercício." });
  d.exercicios.forEach((e, i) => {
    for (const k of ["nome", "orientacao", "frequencia"] as const)
      completo(c, e[k], ["exercicios", i, k]);
    for (const k of ["inicio", "fim"] as const)
      completo(c, e.vigencia[k], ["exercicios", i, "vigencia", k]);
  });
});
export const conteudoFisioSchema = z.union([
  avaliacaoSchema,
  evolucaoSchema,
  planoSchema,
  exerciciosSchema,
]);
export function validarConteudoFisio(tipo: string, conteudo: unknown, final = false) {
  switch (tipo) {
    case "avaliacao":
      return (final ? avaliacaoFinalSchema : avaliacaoSchema).parse(conteudo);
    case "evolucao":
      return (final ? evolucaoFinalSchema : evolucaoSchema).parse(conteudo);
    case "plano":
      return (final ? planoFinalSchema : planoSchema).parse(conteudo);
    case "exercicios":
      return (final ? exerciciosFinalSchema : exerciciosSchema).parse(conteudo);
    case "adendo":
      return adendoAvaliacaoSchema.parse(conteudo);
    default:
      throw new Error("Tipo de registro clínico inválido.");
  }
}
export type EvolucaoFisio = z.infer<typeof evolucaoSchema>;
export type PlanoFisio = z.infer<typeof planoSchema>;
export type ExerciciosFisio = z.infer<typeof exerciciosSchema>;
