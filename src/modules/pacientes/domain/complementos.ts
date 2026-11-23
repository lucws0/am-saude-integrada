import { z } from "zod";
import { dataValida } from "./datas";
const texto = (n: number) =>
  z
    .string()
    .trim()
    .min(2, "Preencha este campo.")
    .max(n, `Use até ${n} caracteres.`)
    .refine((v) => !/[\x00-\x1f\x7f]/.test(v), "Não use caracteres de controle.");
const opcional = (n: number) =>
  z
    .string()
    .trim()
    .max(n)
    .refine((v) => !/[\x00-\x1f\x7f]/.test(v))
    .nullish()
    .transform((v) => v || null);
const data = z.string().refine(dataValida, "Informe uma data válida.");
const dataOpcional = z
  .union([data, z.literal(""), z.null()])
  .optional()
  .transform((v) => v || null);
const contato = {
  nome: texto(150),
  parentesco: texto(60),
  telefone: opcional(24)
    .refine(
      (v) =>
        !v ||
        (/^\+?[\d ()-]+$/.test(v) &&
          v.replace(/\D/g, "").length >= 8 &&
          v.replace(/\D/g, "").length <= 15),
      "Telefone inválido.",
    )
    .transform((v) => v?.replace(/[ ()-]/g, "") ?? null),
  email: opcional(254)
    .refine((v) => !v || z.email().safeParse(v).success, "E-mail inválido.")
    .transform((v) => v?.toLowerCase() ?? null),
};
export const contatoPacienteSchema = z
  .strictObject({ ...contato, emergencia: z.boolean().default(false) })
  .refine((v) => Boolean(v.telefone || v.email), {
    path: ["telefone"],
    message: "Informe telefone ou e-mail.",
  })
  .refine((v) => !v.emergencia || Boolean(v.telefone), {
    path: ["telefone"],
    message: "Contato de emergência precisa de telefone.",
  });
export const responsavelPacienteSchema = z
  .strictObject({
    ...contato,
    tipo: z.enum(["mae", "pai", "tutor", "curador", "outro"]),
    verificacaoReferencia: texto(200),
    verificadoEm: data,
    validadeAte: dataOpcional,
    restricoes: opcional(1000),
  })
  .refine((v) => Boolean(v.telefone || v.email), {
    path: ["telefone"],
    message: "Informe telefone ou e-mail.",
  })
  .refine((v) => !v.validadeAte || v.validadeAte >= v.verificadoEm, {
    path: ["validadeAte"],
    message: "Validade anterior à conferência.",
  });
export const planoPacienteSchema = z.strictObject({
  operadora: texto(100),
  plano: texto(100),
  matricula: z
    .string()
    .trim()
    .min(1, "Informe a matrícula.")
    .max(80)
    .refine((v) => !/[\x00-\x1f\x7f]/.test(v)),
  validadeAte: dataOpcional,
});
export const excecaoRepresentacaoSchema = z.strictObject({
  justificativa: z
    .string()
    .trim()
    .max(1000)
    .refine((v) => !/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(v))
    .min(20, "Descreva a justificativa administrativa com ao menos 20 caracteres."),
  reavaliarEm: data,
});
const versao = z.number().int().positive().max(2147483646);
export const complementoMutacaoSchema = z.discriminatedUnion("acao", [
  z.strictObject({
    acao: z.literal("salvar_contato"),
    versao,
    id: z.uuid().optional(),
    dados: contatoPacienteSchema,
  }),
  z.strictObject({
    acao: z.literal("salvar_responsavel"),
    versao,
    id: z.uuid().optional(),
    dados: responsavelPacienteSchema,
  }),
  z.strictObject({
    acao: z.literal("salvar_plano"),
    versao,
    id: z.uuid().optional(),
    dados: planoPacienteSchema,
  }),
  z.strictObject({ acao: z.literal("inativar_contato"), versao, id: z.uuid() }),
  z.strictObject({ acao: z.literal("inativar_responsavel"), versao, id: z.uuid() }),
  z.strictObject({ acao: z.literal("inativar_plano"), versao, id: z.uuid() }),
  z.strictObject({
    acao: z.literal("autorizar_excecao"),
    versao,
    dados: excecaoRepresentacaoSchema,
  }),
  z.strictObject({ acao: z.literal("revogar_excecao"), versao, id: z.uuid() }),
]);
