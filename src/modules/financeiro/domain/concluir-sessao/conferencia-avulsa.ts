import { z } from "zod";

export const consultaConferenciaAvulsaSchema = z.strictObject({
  eventoId: z.uuid().transform((v) => v.toLowerCase()),
  itemCobrancaId: z
    .uuid()
    .transform((v) => v.toLowerCase())
    .optional(),
  depois: z
    .uuid()
    .transform((v) => v.toLowerCase())
    .optional(),
});
const estruturaSchema = z.strictObject({
  quantidade: z.number().int().positive(),
  totalItens: z.number().int().positive(),
  estado: z.enum(["em_aberto", "parcial", "pago", "vencido", "cancelado"]),
});
/** Estrutura de uma candidata, nunca autorização para vincular ou emitir dívida. */
export function classificarCandidataAvulsa(entrada: unknown) {
  const d = estruturaSchema.parse(entrada);
  const restricoes: ("cobranca_cancelada" | "multiplos_itens" | "multiplas_unidades")[] = [];
  if (d.estado === "cancelado") restricoes.push("cobranca_cancelada");
  if (d.totalItens !== 1) restricoes.push("multiplos_itens");
  if (d.quantidade !== 1) restricoes.push("multiplas_unidades");
  return {
    estrutura: restricoes.length ? ("exige_conciliacao" as const) : ("item_individual" as const),
    restricoes,
    vinculoAutomaticoAutorizado: false as const,
  };
}
