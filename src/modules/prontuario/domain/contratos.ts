import { z } from "zod";
export const especialidadeSchema = z.enum(["psicologia", "fisioterapia"]);
export const abrirSchema = z.strictObject({
  pacienteId: z.uuid(),
  especialidade: especialidadeSchema,
});
export const listarSchema = abrirSchema.extend({ depois: z.uuid().optional() });
export const timelineSchema = z.strictObject({
  prontuarioId: z.uuid(),
  depois: z.uuid().optional(),
});
export const recursoClinico = (e: z.infer<typeof especialidadeSchema>) =>
  e === "psicologia" ? ("registroPsicologico" as const) : ("fisioterapia" as const);
