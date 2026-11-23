import { z } from "zod";

// Limite mantém o artefato importável pelo transporte administrativo de 8 KiB.
export const trilhaContatosSchema = z.strictObject({
  formato: z.literal(1),
  // Rótulo externo opcional mantém compatibilidade com trilhas emitidas antes do discriminador.
  finalidade: z.enum(["reaplicacao_contatos", "reaplicacao_eliminacao"]).optional(),
  solicitacaoOrigemId: z.uuid(),
  artefatoId: z.uuid(),
  envelope: z.string().min(1).max(7000),
});
export type TrilhaContatos = z.infer<typeof trilhaContatosSchema>;

export const registroDescarteContatosSchema = z
  .object({
    operacao: z.enum(["contatos_removidos", "trilha_contatos_importada"]),
    categoria: z.literal("contatos"),
    pacienteId: z.uuid(),
    formatoDescarte: z.literal(1),
    removidos: z.number().int().nonnegative(),
    contatosRemovidosIds: z.array(z.uuid()),
  })
  .refine(
    (r) =>
      r.removidos === r.contatosRemovidosIds.length &&
      new Set(r.contatosRemovidosIds).size === r.contatosRemovidosIds.length,
  );
