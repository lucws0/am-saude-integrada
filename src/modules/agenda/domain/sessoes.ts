import { z } from "zod";
export const linkTeleatendimentoSchema = z
  .string()
  .trim()
  .max(2048)
  .refine((v) => !/[\x00-\x20\x7f]/.test(v), "Informe um link HTTPS válido.")
  .refine((v) => {
    try {
      const u = new URL(v);
      return u.protocol === "https:" && Boolean(u.hostname) && !u.username && !u.password;
    } catch {
      return false;
    }
  }, "Informe um link HTTPS sem credenciais embutidas.")
  .transform((v) => new URL(v).href);
export const agendamentoSchema = z
  .strictObject({
    chavePedido: z.uuid(),
    pacienteId: z.uuid(),
    profissionalId: z.uuid(),
    servicoId: z.uuid(),
    salaId: z.uuid().nullable().optional(),
    modalidade: z.enum(["presencial", "online"]),
    inicio: z.iso.datetime({ offset: true }),
    duracaoMin: z.number().int().min(5).max(240).optional(),
    motivoExcecao: z
      .string()
      .trim()
      .min(10)
      .max(200)
      .refine((v) => !/[\x00-\x1f\x7f]/.test(v))
      .optional(),
    linkTeleatendimento: linkTeleatendimentoSchema.optional(),
  })
  .refine(
    (v) =>
      v.modalidade === "online"
        ? Boolean(v.linkTeleatendimento) && !v.salaId
        : Boolean(v.salaId) && !v.linkTeleatendimento,
    {
      path: ["linkTeleatendimento"],
      message: "Online exige link HTTPS e dispensa sala; presencial exige sala e dispensa link.",
    },
  );
export const opcoesSessaoSchema = z
  .strictObject({
    tipo: z.enum(["paciente", "profissional", "servico", "sala"]),
    pacienteId: z.uuid().optional(),
    profissionalId: z.uuid().optional(),
    modalidade: z.enum(["presencial", "online"]).optional(),
    depois: z.uuid().optional(),
  })
  .refine(
    (v) => v.tipo !== "profissional" || Boolean(v.pacienteId),
    "Selecione o paciente antes do profissional.",
  );

export function especialidadesHabilitadas(
  habilitacoes: { especialidade: string; conselho: string }[],
  perfis: string[],
): ("psicologia" | "fisioterapia")[] {
  const disponiveis = new Set(perfis);
  return habilitacoes.flatMap((h) =>
    h.especialidade === "psicologia" && h.conselho === "CRP" && disponiveis.has("psicologo")
      ? ["psicologia" as const]
      : h.especialidade === "fisioterapia" &&
          h.conselho === "CREFITO" &&
          disponiveis.has("fisioterapeuta")
        ? ["fisioterapia" as const]
        : [],
  );
}
