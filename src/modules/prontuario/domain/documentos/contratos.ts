import { z } from "zod";

const texto = (max: number) =>
  z
    .string()
    .trim()
    .min(1, "Preencha o campo.")
    .max(max)
    .refine(
      (s) => !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(s),
      "Remova caracteres de controle.",
    );
/** Snapshot técnico explícito. Não aceita referência a nota privada ou HTML executável. */
export const documentoClinicoSchema = z
  .strictObject({
    formato: z.literal(1),
    id: z.uuid(),
    modelo: z.enum(["declaracao", "atestado", "relatorio"]),
    versaoModelo: z.literal(1),
    categoria: z.enum(["psicologia", "fisioterapia"]),
    clinica: texto(160),
    paciente: texto(200),
    emitente: texto(200),
    conselho: z.enum(["CRP", "CREFITO"]),
    registroConselho: texto(60),
    emitidoEm: z.iso.datetime({ offset: true }),
    fuso: texto(80).refine((s) => {
      try {
        new Intl.DateTimeFormat("pt-BR", { timeZone: s });
        return true;
      } catch {
        return false;
      }
    }, "Fuso inválido."),
    finalidade: texto(300),
    destinatario: texto(200),
    texto: texto(16000),
  })
  .superRefine((d, ctx) => {
    if (
      (d.categoria === "psicologia" && d.conselho !== "CRP") ||
      (d.categoria === "fisioterapia" && d.conselho !== "CREFITO")
    )
      ctx.addIssue({
        code: "custom",
        path: ["conselho"],
        message: "Conselho incompatível com a categoria.",
      });
    if (new TextEncoder().encode(JSON.stringify(d)).length > 48000)
      ctx.addIssue({
        code: "custom",
        path: ["texto"],
        message: "Documento excede o limite de bytes.",
      });
  });
export type DocumentoClinico = z.infer<typeof documentoClinicoSchema>;
export const titulosDocumentos = {
  declaracao: "Declaração de comparecimento",
  atestado: "Atestado",
  relatorio: "Relatório profissional",
} as const;

/** O navegador fornece apenas texto explícito e origem clínica; identidade vem do servidor. */
export const pedidoPreviaDocumentoSchema = z.strictObject({
  recurso: z.enum(["registroPsicologico", "fisioterapia"]),
  registroId: z.uuid(),
  modelo: z.enum(["declaracao", "atestado", "relatorio"]),
  finalidade: texto(300),
  destinatario: texto(200),
  texto: texto(16000),
});
