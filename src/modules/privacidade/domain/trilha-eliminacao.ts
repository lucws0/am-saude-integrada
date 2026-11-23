import { z } from "zod";

/** Tombstone externo da eliminação: apenas IDs opacos, sem conteúdo de anexo. */
export const trilhaEliminacaoSchema = z.strictObject({
  formato: z.literal(1),
  finalidade: z.literal("reaplicacao_eliminacao"),
  solicitacaoOrigemId: z.uuid(),
  artefatoId: z.uuid(),
  envelope: z.string().min(1).max(7000),
});
export type TrilhaEliminacao = z.infer<typeof trilhaEliminacaoSchema>;

export const categoriasEliminacao = [
  "clinico",
  "nota_privada",
  "financeiro",
  "anexos",
  "backups",
  "representacao",
] as const;

const contagemValida = (r: { eliminados: number; anexosRemovidosIds: string[] }) =>
  r.eliminados === r.anexosRemovidosIds.length &&
  new Set(r.anexosRemovidosIds).size === r.anexosRemovidosIds.length;

export const registroDescarteAnexosSchema = z
  .object({
    operacao: z.literal("eliminado"),
    categoria: z.enum(categoriasEliminacao),
    pacienteId: z.uuid(),
    formatoDescarte: z.literal(1),
    eliminados: z.number().int().nonnegative(),
    anexosRemovidosIds: z.array(z.uuid()),
  })
  .refine(contagemValida);
export type RegistroDescarteAnexos = z.infer<typeof registroDescarteAnexosSchema>;

/** Comando importado preserva a operação de origem para auditoria; a reaplicação normaliza. */
export const registroTrilhaEliminacaoSchema = z
  .object({
    operacao: z.enum(["eliminado", "trilha_eliminacao_importada"]),
    categoria: z.enum(categoriasEliminacao),
    pacienteId: z.uuid(),
    formatoDescarte: z.literal(1),
    eliminados: z.number().int().nonnegative(),
    anexosRemovidosIds: z.array(z.uuid()),
  })
  .refine(contagemValida);
