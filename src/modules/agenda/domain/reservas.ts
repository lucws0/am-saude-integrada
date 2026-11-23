import { z } from "zod";
import { ErroAgenda } from "./configuracao";
const base = {
  referenciaId: z.uuid(),
  inicio: z.iso.datetime({ offset: true }),
  fim: z.iso.datetime({ offset: true }),
};
function instanteMicros(v: string): bigint | null {
  const ms = Date.parse(v),
    fracao = v.match(/\.(\d+)(?:Z|[+-]\d{2}:\d{2})$/)?.[1] ?? "";
  if (!Number.isFinite(ms) || fracao.length > 6) return null;
  return BigInt(ms) * BigInt(1000) + BigInt(fracao.slice(3).padEnd(3, "0") || "0");
}
export const pedidoReservaSchema = z
  .discriminatedUnion("tipo", [
    z.strictObject({
      ...base,
      tipo: z.literal("sessao"),
      profissionalId: z.uuid(),
      pacienteId: z.uuid(),
      salaId: z.uuid().nullable().optional(),
    }),
    z
      .strictObject({
        ...base,
        tipo: z.literal("bloqueio"),
        profissionalId: z.uuid().nullable().optional(),
        salaId: z.uuid().nullable().optional(),
      })
      .refine((v) => Boolean(v.profissionalId || v.salaId), "Bloqueio exige profissional ou sala."),
  ])
  .refine((v) => {
    const inicio = instanteMicros(v.inicio),
      fim = instanteMicros(v.fim);
    return inicio !== null && fim !== null && fim > inicio;
  }, "O fim deve ser posterior ao início; use até seis casas decimais nos segundos.");
export type PedidoReserva = z.infer<typeof pedidoReservaSchema>;
export const liberacaoReservaSchema = z.strictObject({
  id: z.uuid(),
  versao: z.number().int().positive().max(2147483646),
  motivo: z
    .string()
    .trim()
    .min(10)
    .max(200)
    .refine((v) => !/[\x00-\x1f\x7f]/.test(v)),
});
export function recursosOrdenados(p: PedidoReserva) {
  const itens: { tipo: "paciente" | "profissional" | "sala"; id: string }[] = [];
  if (p.tipo === "sessao") itens.push({ tipo: "paciente", id: p.pacienteId });
  if (p.profissionalId) itens.push({ tipo: "profissional", id: p.profissionalId });
  if (p.salaId) itens.push({ tipo: "sala", id: p.salaId });
  return itens.sort((a, b) =>
    a.tipo < b.tipo ? -1 : a.tipo > b.tipo ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0,
  );
}
export class ConflitoReserva extends ErroAgenda {
  constructor() {
    super(
      409,
      "CONFLITO_HORARIO",
      "Esse horário já está reservado ou bloqueado para um dos recursos selecionados. Escolha outro intervalo.",
    );
  }
}
