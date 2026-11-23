import { z } from "zod";
import { dataFinanceiraNoFuso, dataVencimentoSchema, derivarSaldoCobranca } from "./cobrancas";
import { centavosSchema } from "./precos";
import { metodosPagamento } from "./pagamentos";

const idConsulta = z.uuid().transform((valor) => valor.toLowerCase());
// Datas civis de quatro dígitos, sem limitar a extensão histórica da consulta.
const dataConsulta = dataVencimentoSchema.refine(
  (valor) => valor >= "0001-01-01" && valor <= "9999-12-31",
  "Use uma data entre 0001-01-01 e 9999-12-31.",
);
export const consultaInadimplenciaSchema = z
  .strictObject({
    pacienteId: idConsulta.optional(),
    profissionalId: idConsulta.optional(),
    inicio: dataConsulta.optional(),
    fim: dataConsulta.optional(),
    metodo: z.enum(metodosPagamento).optional(),
    depois: idConsulta.optional(),
  })
  .refine((d) => !d.inicio || !d.fim || d.inicio <= d.fim, {
    path: ["fim"],
    message: "O vencimento final deve ser igual ou posterior ao inicial.",
  });
export type ConsultaInadimplencia = z.output<typeof consultaInadimplenciaSchema>;

const entradaSchema = z.strictObject({
  liquidoCentavos: centavosSchema,
  recebidoCentavos: centavosSchema,
  vencimento: dataVencimentoSchema,
  cancelado: z.boolean(),
  instante: z.date(),
  fusoHorario: z.string().min(1),
});

/** UTC serve apenas como índice de datas civis, não como fuso da clínica. */
function indiceDia(data: string): number {
  return new Date(`${data}T00:00:00.000Z`).getTime() / 86_400_000;
}

/**
 * Contrato interno: instante/fuso e soma líquida de alocações não estornadas
 * devem ser conferidos pelo servidor autorizado. Não consulta nem altera o razão.
 */
export function derivarInadimplencia(entrada: unknown) {
  const d = entradaSchema.parse(entrada);
  const hoje = dataFinanceiraNoFuso(d.instante, d.fusoHorario);
  const saldo = derivarSaldoCobranca({
    liquidoCentavos: d.liquidoCentavos,
    recebidoCentavos: d.recebidoCentavos,
    vencimento: d.vencimento,
    hoje,
    cancelado: d.cancelado,
  });
  return Object.freeze({
    hoje,
    ...saldo,
    diasEmAtraso: saldo.emAtraso ? indiceDia(hoje) - indiceDia(d.vencimento) : 0,
  });
}
