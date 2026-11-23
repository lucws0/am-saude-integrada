import { z } from "zod";
import { centavosSchema } from "./precos";

export const dataVencimentoSchema = z.iso.date();
export const pagadorCobrancaSchema = z.discriminatedUnion("tipo", [
  z.strictObject({ tipo: z.literal("paciente"), pacienteId: z.uuid() }),
  z.strictObject({ tipo: z.literal("responsavel"), responsavelId: z.uuid() }),
]);
const itemSchema = z.strictObject({
  snapshotPrecoId: z.uuid(),
  valorCentavos: centavosSchema,
});
/** Contrato interno: itens e valores vêm de snapshots carregados pelo servidor. */
export const baseCobrancaSchema = z.strictObject({
  pacienteId: z.uuid(),
  pagador: pagadorCobrancaSchema,
  vencimento: dataVencimentoSchema,
  itens: z.array(itemSchema).min(1).max(50),
  descontoCentavos: centavosSchema,
});
export type BaseCobranca = z.infer<typeof baseCobrancaSchema>;
export type EstadoCobranca = "em_aberto" | "parcial" | "pago" | "vencido" | "cancelado";

export function calcularTotalCobranca(entrada: unknown) {
  const d = baseCobrancaSchema.parse(entrada);
  if (d.pagador.tipo === "paciente" && d.pagador.pacienteId !== d.pacienteId)
    throw new Error("O pagador paciente deve ser o titular da cobrança.");
  if (new Set(d.itens.map((i) => i.snapshotPrecoId)).size !== d.itens.length)
    throw new Error("O mesmo snapshot não pode compor dois itens da cobrança.");
  const bruto = d.itens.reduce((s, i) => s + BigInt(i.valorCentavos), 0n);
  const brutoCentavos = centavosSchema.parse(Number(bruto));
  if (d.descontoCentavos > brutoCentavos) throw new Error("Desconto excede o valor bruto.");
  return Object.freeze({
    brutoCentavos,
    descontoCentavos: d.descontoCentavos,
    liquidoCentavos: Number(bruto - BigInt(d.descontoCentavos)),
  });
}
const saldoSchema = z.strictObject({
  liquidoCentavos: centavosSchema,
  recebidoCentavos: centavosSchema,
  vencimento: dataVencimentoSchema,
  hoje: dataVencimentoSchema,
  cancelado: z.boolean(),
});
/** Recebido é a soma líquida das alocações persistidas; não é um valor do navegador. */
export function derivarSaldoCobranca(entrada: unknown) {
  const d = saldoSchema.parse(entrada);
  if (d.recebidoCentavos > d.liquidoCentavos)
    throw new Error("Alocações excedem o valor líquido da cobrança.");
  if (d.cancelado && d.recebidoCentavos !== 0)
    throw new Error("Estorne as alocações antes de cancelar a cobrança.");
  const saldoCentavos = Number(BigInt(d.liquidoCentavos) - BigInt(d.recebidoCentavos));
  const emAtraso = !d.cancelado && saldoCentavos > 0 && d.vencimento < d.hoje;
  const estado: EstadoCobranca = d.cancelado
    ? "cancelado"
    : saldoCentavos === 0
      ? "pago"
      : emAtraso
        ? "vencido"
        : d.recebidoCentavos > 0
          ? "parcial"
          : "em_aberto";
  return Object.freeze({
    estado,
    recebidoCentavos: d.recebidoCentavos,
    saldoCentavos: d.cancelado ? 0 : saldoCentavos,
    emAtraso,
    recebimentoParcial: d.recebidoCentavos > 0 && saldoCentavos > 0,
  });
}

/** Data civil no fuso da clínica; nunca recorta a data UTC para decidir inadimplência. */
export function dataFinanceiraNoFuso(instante: Date, fuso: string): string {
  if (!Number.isFinite(instante.getTime())) throw new Error("Instante inválido.");
  const partes = new Intl.DateTimeFormat("en-CA", {
    timeZone: fuso,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(instante);
  const obter = (tipo: string) => partes.find((p) => p.type === tipo)?.value;
  return dataVencimentoSchema.parse(`${obter("year")}-${obter("month")}-${obter("day")}`);
}
