import { z } from "zod";
const texto = (min: number, max: number) =>
  z
    .string()
    .trim()
    .min(min, `Use pelo menos ${min} caracteres.`)
    .max(max)
    .refine((v) => !/[\x00-\x1f\x7f]/.test(v), "Não use caracteres de controle.");
export const FINALIDADES = {
  ciencia_aviso: "Ciência do aviso de privacidade",
  assistencia: "Consentimento assistencial",
  comunicacao_email: "Comunicação opcional por e-mail",
  comunicacao_whatsapp: "Comunicação opcional por WhatsApp",
} as const;
const versao = z.number().int().positive().max(2147483647);
const instante = z.iso.datetime({ offset: true });
export const decisaoSchema = z
  .strictObject({
    finalidade: z.enum([
      "ciencia_aviso",
      "assistencia",
      "comunicacao_email",
      "comunicacao_whatsapp",
    ]),
    estado: z.enum(["ciencia", "aceite", "recusa"]),
    termoCodigo: texto(2, 60),
    termoVersao: texto(1, 40),
    termoTexto: z
      .string()
      .trim()
      .min(20)
      .max(3000)
      .refine((v) => !/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(v)),
    baseLegalReferencia: texto(5, 200),
    signatario: z.enum(["paciente", "responsavel"]),
    responsavelId: z.uuid().nullable().optional(),
    evidenciaReferencia: texto(5, 200),
    ocorridoEm: instante,
  })
  .refine(
    (d) => (d.finalidade === "ciencia_aviso" ? d.estado !== "aceite" : d.estado !== "ciencia"),
    { path: ["estado"], message: "Escolha uma decisão compatível com a finalidade." },
  )
  .refine((d) => (d.signatario === "responsavel") === Boolean(d.responsavelId), {
    path: ["responsavelId"],
    message: "Selecione o responsável ou o paciente como signatário.",
  });
export const vinculoMutacaoSchema = z.discriminatedUnion("acao", [
  z
    .strictObject({
      acao: z.literal("criar_vinculo"),
      versao,
      profissionalId: z.uuid(),
      iniciaEm: instante,
      encerraEm: instante.nullable().optional(),
    })
    .refine((d) => !d.encerraEm || new Date(d.encerraEm) > new Date(d.iniciaEm), {
      path: ["encerraEm"],
      message: "O fim precisa ser posterior ao início.",
    }),
  z.strictObject({
    acao: z.literal("encerrar_vinculo"),
    versao,
    id: z.uuid(),
    motivo: texto(5, 200),
  }),
  z.strictObject({ acao: z.literal("registrar_decisao"), versao, dados: decisaoSchema }),
  z.strictObject({
    acao: z.literal("revogar_consentimento"),
    versao,
    id: z.uuid(),
    signatario: z.enum(["paciente", "responsavel"]),
    responsavelId: z.uuid().nullable().optional(),
    evidenciaReferencia: texto(5, 200),
    ocorridoEm: instante,
  }),
]);
export const paginacaoVinculosSchema = z.strictObject({
  depoisVinculo: z.uuid().optional(),
  depoisConsentimento: z.uuid().optional(),
});
export const profissionaisBuscaSchema = z.strictObject({ depois: z.uuid().optional() });
