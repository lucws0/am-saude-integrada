import { z } from "zod";

const nome = z.string().trim().min(2).max(150);
export const dadosUsuarioSchema = z.strictObject({
  clinicaId: z.uuid(),
  nome,
  email: z.string().trim().toLowerCase().pipe(z.email().max(254)),
});

export const dadosClinicaSchema = z.strictObject({
  nome,
  fusoHorario: z
    .string()
    .trim()
    .refine((valor) => {
      try {
        new Intl.DateTimeFormat("pt-BR", { timeZone: valor });
        return valor.length > 0;
      } catch {
        return false;
      }
    }, "Fuso horário inválido")
    .default("America/Maceio"),
});

export const habilitacaoSchema = z
  .strictObject({
    especialidade: z.enum(["psicologia", "fisioterapia"]),
    conselho: z.enum(["CRP", "CREFITO"]),
    regiao: z
      .union([
        z.number(),
        z
          .string()
          .regex(/^\d{1,3}$/)
          .transform(Number),
      ])
      .pipe(z.number().int().min(1).max(999)),
    uf: z
      .string()
      .trim()
      .toUpperCase()
      .pipe(
        z.enum([
          "AC",
          "AL",
          "AP",
          "AM",
          "BA",
          "CE",
          "DF",
          "ES",
          "GO",
          "MA",
          "MT",
          "MS",
          "MG",
          "PA",
          "PB",
          "PR",
          "PE",
          "PI",
          "RJ",
          "RN",
          "RS",
          "RO",
          "RR",
          "SC",
          "SP",
          "SE",
          "TO",
        ]),
      ),
    numeroRegistro: z
      .string()
      .trim()
      .toUpperCase()
      .min(1)
      .max(30)
      .regex(/^[A-Z0-9]+(?:[-/][A-Z0-9]+)*$/),
  })
  .superRefine((dados, contexto) => {
    if (dados.conselho !== (dados.especialidade === "psicologia" ? "CRP" : "CREFITO")) {
      contexto.addIssue({
        code: "custom",
        path: ["conselho"],
        message: "Conselho incompatível com a especialidade",
      });
    }
  });
