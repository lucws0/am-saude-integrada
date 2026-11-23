import { z } from "zod";
export const LIMITE_CENTAVOS = 999_999_999;
export const centavosSchema = z.number().int().min(0).max(LIMITE_CENTAVOS);
export const regraRepasseSchema = z.discriminatedUnion("tipo", [
  z.strictObject({ tipo: z.literal("fixo"), valorCentavos: centavosSchema }),
  z.strictObject({ tipo: z.literal("percentual"), pontosBase: z.number().int().min(0).max(10000) }),
]);
export type RegraRepasse = z.infer<typeof regraRepasseSchema>;
/** Apenas texto BRL estrito. Não usa ponto flutuante, notação científica ou correção ambígua. */
export function interpretarCentavos(entrada: unknown): number {
  const s = z
    .string()
    .trim()
    .max(20)
    .regex(/^(?:0|[1-9]\d*|[1-9]\d{0,2}(?:\.\d{3})+)(?:,\d{1,2})?$/)
    .parse(entrada);
  const [inteiro, decimal = ""] = s.split(",");
  const n = BigInt(inteiro.replaceAll(".", "")) * 100n + BigInt(decimal.padEnd(2, "0"));
  if (n > BigInt(LIMITE_CENTAVOS)) throw new Error("Valor excede o limite permitido.");
  return Number(n);
}
export function formatarCentavos(entrada: unknown): string {
  const n = BigInt(centavosSchema.parse(entrada));
  return `R$ ${(n / 100n).toLocaleString("pt-BR")},${String(n % 100n).padStart(2, "0")}`;
}
/** Base total elegível, não uma parcela. Rateio de recebimentos pertence à T-5.9. */
export function calcularRepasseCentavos(base: unknown, entrada: unknown): number {
  const valor = centavosSchema.parse(base),
    regra = regraRepasseSchema.parse(entrada);
  if (regra.tipo === "fixo") {
    if (regra.valorCentavos > valor) throw new Error("Repasse fixo excede a base elegível.");
    return regra.valorCentavos;
  }
  return Number((BigInt(valor) * BigInt(regra.pontosBase) + 5000n) / 10000n);
}
export const regraPrecoSchema = z
  .strictObject({
    id: z.uuid(),
    clinicaId: z.uuid(),
    servicoId: z.uuid(),
    profissionalId: z.uuid().nullable(),
    inicioEm: z.iso.datetime({ offset: true }),
    fimEm: z.iso.datetime({ offset: true }).nullable(),
    valorCentavos: centavosSchema,
    repasse: regraRepasseSchema,
  })
  .superRefine((d, ctx) => {
    if (d.fimEm && Date.parse(d.fimEm) <= Date.parse(d.inicioEm))
      ctx.addIssue({
        code: "custom",
        path: ["fimEm"],
        message: "Fim deve ser posterior ao início.",
      });
    if (d.repasse.tipo === "fixo" && d.repasse.valorCentavos > d.valorCentavos)
      ctx.addIssue({ code: "custom", path: ["repasse"], message: "Repasse fixo excede o preço." });
  });
export type RegraPreco = z.infer<typeof regraPrecoSchema>;
export class PrecoNaoConfigurado extends Error {
  constructor() {
    super("Não há preço vigente configurado para este serviço e profissional.");
  }
}
export class PrecoAmbiguo extends Error {
  constructor() {
    super("Há regras comerciais sobrepostas no mesmo escopo. Corrija a vigência.");
  }
}
export function selecionarPreco(entrada: unknown, regras: unknown) {
  const q = z
    .strictObject({
      clinicaId: z.uuid(),
      servicoId: z.uuid(),
      profissionalId: z.uuid(),
      instante: z.iso.datetime({ offset: true }),
    })
    .parse(entrada);
  const todas = z.array(regraPrecoSchema).parse(regras),
    t = Date.parse(q.instante);
  const vigentes = todas.filter(
    (r) =>
      r.clinicaId === q.clinicaId &&
      r.servicoId === q.servicoId &&
      Date.parse(r.inicioEm) <= t &&
      (!r.fimEm || t < Date.parse(r.fimEm)),
  );
  const especificas = vigentes.filter((r) => r.profissionalId === q.profissionalId),
    gerais = vigentes.filter((r) => r.profissionalId === null);
  if (especificas.length > 1 || gerais.length > 1) throw new PrecoAmbiguo();
  const r = especificas[0] ?? gerais[0];
  if (!r) throw new PrecoNaoConfigurado();
  return Object.freeze({
    formato: 1 as const,
    moeda: "BRL" as const,
    regraPrecoId: r.id,
    clinicaId: q.clinicaId,
    servicoId: q.servicoId,
    profissionalId: q.profissionalId,
    instante: new Date(q.instante).toISOString(),
    origem: especificas.length ? ("profissional_servico" as const) : ("servico" as const),
    inicioEm: r.inicioEm,
    fimEm: r.fimEm,
    valorCentavos: r.valorCentavos,
    repasse: Object.freeze({ ...r.repasse }),
  });
}
