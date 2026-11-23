import { z } from "zod";

const data = z.iso.date().refine((v) => v >= "1900-01-01" && v <= "9998-12-31");
export const periodoDashboardSchema = z
  .strictObject({ inicio: data, fim: data })
  .refine(
    (d) => d.inicio <= d.fim && (Date.parse(d.fim) - Date.parse(d.inicio)) / 86400000 <= 365,
    { message: "Informe um período ordenado de até 366 dias.", path: ["fim"] },
  );
export type PeriodoDashboard = z.output<typeof periodoDashboardSchema>;
const contador = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
export const producaoSchema = z.strictObject({
  profissionalId: z.uuid(),
  nome: z.string(),
  total: contador,
  compareceu: contador,
  faltou: contador,
  pendentes: contador,
  canceladas: contador,
  remarcadas: contador,
});
export const financeiroSchema = z.strictObject({
  emitidoCentavos: z.string().regex(/^\d+$/),
  canceladoCentavos: z.string().regex(/^\d+$/),
  recebidoCentavos: z.string().regex(/^\d+$/),
  estornadoCentavos: z.string().regex(/^\d+$/),
});
export function percentual(numerador: number, denominador: number): number | null {
  contador.parse(numerador);
  contador.parse(denominador);
  if (!denominador) return null;
  return (
    Number((BigInt(numerador) * 10000n + BigInt(denominador) / 2n) / BigInt(denominador)) / 100
  );
}
export function resumirProducao(entrada: unknown) {
  const profissionais = z.array(producaoSchema).parse(entrada);
  const somar = (
    campo: "total" | "compareceu" | "faltou" | "pendentes" | "canceladas" | "remarcadas",
  ) => contador.parse(profissionais.reduce((s, p) => s + p[campo], 0));
  const compareceu = somar("compareceu"),
    faltou = somar("faltou");
  return {
    profissionais,
    total: somar("total"),
    compareceu,
    faltou,
    pendentes: somar("pendentes"),
    canceladas: somar("canceladas"),
    remarcadas: somar("remarcadas"),
    desfechos: contador.parse(compareceu + faltou),
    taxaFaltas: percentual(faltou, compareceu + faltou),
  };
}
export function resumirFinanceiro(entrada: unknown) {
  const d = financeiroSchema.parse(entrada);
  return {
    ...d,
    faturadoLiquidoCentavos: String(BigInt(d.emitidoCentavos) - BigInt(d.canceladoCentavos)),
    recebidoLiquidoCentavos: String(BigInt(d.recebidoCentavos) - BigInt(d.estornadoCentavos)),
  };
}
export function formatarTotalCentavos(valor: string): string {
  if (!/^-?\d+$/.test(valor)) throw new Error("Total monetário inválido.");
  const n = BigInt(valor),
    absoluto = n < 0n ? -n : n;
  return `${n < 0n ? "−" : ""}R$ ${(absoluto / 100n).toLocaleString("pt-BR")},${String(absoluto % 100n).padStart(2, "0")}`;
}
