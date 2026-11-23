import { z } from "zod";
const texto = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .refine((s) => !/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(s), "Não use caracteres de controle.");
const limite = <T extends z.ZodType>(s: T) =>
  s.refine(
    (d) => new TextEncoder().encode(JSON.stringify(d)).byteLength <= 24576,
    "Conteúdo excede o limite de 24 KiB.",
  );
const instante = z.union([
  z.literal(""),
  z.iso.datetime({ offset: true }).transform((v) => new Date(v).toISOString()),
]);
export const registroPsicologicoSchema = limite(
  z.strictObject({
    formato: z.literal(1),
    atendimentoEm: instante,
    demanda: texto(4000),
    objetivo: texto(4000),
    procedimentos: texto(4000),
    evolucao: texto(4000),
    encaminhamentos: texto(2000),
  }),
);
export const registroPsicologicoFinalSchema = registroPsicologicoSchema.superRefine((d, c) => {
  for (const k of ["atendimentoEm", "demanda", "objetivo", "procedimentos", "evolucao"] as const)
    if (!d[k])
      c.addIssue({ code: "custom", path: [k], message: "Preencha este campo antes de finalizar." });
  if (d.atendimentoEm && Date.parse(d.atendimentoEm) > Date.now())
    c.addIssue({
      code: "custom",
      path: ["atendimentoEm"],
      message: "O atendimento não pode estar no futuro ao finalizar.",
    });
});
export const notaPrivadaSchema = limite(
  z.strictObject({ formato: z.literal(1), texto: texto(8000) }),
);
export const notaPrivadaFinalSchema = notaPrivadaSchema.refine((d) => d.texto.length > 0, {
  path: ["texto"],
  message: "Preencha a nota antes de finalizar.",
});
export const adendoPsicologiaSchema = notaPrivadaSchema.refine((d) => d.texto.length >= 10, {
  path: ["texto"],
  message: "Descreva a complementação em pelo menos 10 caracteres.",
});
export type RecursoPsicologia = "registroPsicologico" | "notaPrivada";
export function validarConteudoPsicologia(
  recurso: RecursoPsicologia,
  tipo: string,
  d: unknown,
  final = false,
) {
  if (tipo === "adendo") return adendoPsicologiaSchema.parse(d);
  if (recurso === "notaPrivada")
    return (final ? notaPrivadaFinalSchema : notaPrivadaSchema).parse(d);
  return (final ? registroPsicologicoFinalSchema : registroPsicologicoSchema).parse(d);
}
const versao = z.number().int().positive().max(2147483646);
const editar = (conteudo: z.ZodType) =>
  z.strictObject({ acao: z.literal("editar"), id: z.uuid(), versao, conteudo });
const finalizar = z.strictObject({ acao: z.literal("finalizar"), id: z.uuid(), versao });
const adendo = z.strictObject({
  acao: z.literal("adendo"),
  id: z.uuid(),
  chavePedido: z.uuid(),
  conteudo: adendoPsicologiaSchema,
});
export const comandoRegistroPsicologicoSchema = z.discriminatedUnion("acao", [
  z.strictObject({
    acao: z.literal("criar"),
    prontuarioId: z.uuid(),
    chavePedido: z.uuid(),
    conteudo: registroPsicologicoSchema,
  }),
  editar(registroPsicologicoSchema),
  finalizar,
  adendo,
]);
export const comandoNotaPrivadaSchema = z.discriminatedUnion("acao", [
  z.strictObject({
    acao: z.literal("criar"),
    registroPsicologicoId: z.uuid(),
    chavePedido: z.uuid(),
    conteudo: notaPrivadaSchema,
  }),
  editar(notaPrivadaSchema),
  finalizar,
  adendo,
]);
export class ConflitoPsicologia extends Error {
  constructor(
    readonly codigo:
      "VERSAO" | "FINALIZADO" | "PEDIDO_DIVERGENTE" | "PAI_NAO_FINALIZADO" | "NOTA_EXISTENTE",
  ) {
    super(
      {
        VERSAO: "O registro mudou. Preserve seus campos e consulte a versão atual.",
        FINALIZADO: "Registro finalizado aceita somente adendo.",
        PEDIDO_DIVERGENTE: "Este pedido já foi usado com outros dados.",
        PAI_NAO_FINALIZADO: "Finalize o registro profissional antes de criar a nota privada.",
        NOTA_EXISTENTE:
          "Este registro profissional já possui sua nota privada. Consulte a nota existente.",
      }[codigo],
    );
  }
}
