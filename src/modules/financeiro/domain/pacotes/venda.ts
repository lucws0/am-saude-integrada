import { z } from "zod";
import { centavosSchema, LIMITE_CENTAVOS } from "../precos";
import { pacoteSchema } from "./saldo";

const id = z.uuid().transform((v) => v.toLowerCase());
/** Entrada do operador: preço e quitação nunca são aceitos do navegador. */
export const venderPacoteSchema = z
  .strictObject({
    chavePedido: id,
    pacienteId: id,
    servicoId: id,
    profissionalId: id.nullable(),
    quantidade: z.number().int().min(1).max(500),
    iniciaEm: z.iso.date(),
    validadeAte: z.iso.date().nullable(),
    vencimento: z.iso.date(),
    regraConferidaId: id,
  })
  .refine((v) => !v.validadeAte || v.validadeAte >= v.iniciaEm, "Validade inválida.");

/** Snapshot interno, carregado e autorizado pelo servidor na transação de venda. */
export function calcularVendaPacote(entrada: unknown) {
  const v = z
    .strictObject({
      pacote: pacoteSchema,
      snapshotPrecoId: id,
      valorUnitarioCentavos: centavosSchema.refine((n) => n > 0),
    })
    .parse(entrada);
  const total = BigInt(v.valorUnitarioCentavos) * BigInt(v.pacote.quantidade);
  if (total > BigInt(LIMITE_CENTAVOS))
    throw new Error("Total do pacote excede o limite permitido.");
  return Object.freeze({
    pacoteId: v.pacote.id,
    snapshotPrecoId: v.snapshotPrecoId,
    quantidade: v.pacote.quantidade,
    valorUnitarioCentavos: v.valorUnitarioCentavos,
    brutoCentavos: Number(total),
    liquidoCentavos: Number(total),
  });
}

/** Apenas elegibilidade financeira: não grava crédito e não substitui lock/auditoria. */
export function conferirQuitacaoVendaPacote(entrada: unknown) {
  const v = z
    .strictObject({
      liquidoCentavos: centavosSchema.refine((n) => n > 0),
      recebidoCentavos: centavosSchema,
      cancelada: z.boolean(),
    })
    .parse(entrada);
  if (v.cancelada || v.recebidoCentavos !== v.liquidoCentavos)
    throw new Error("Crédito do pacote exige venda não cancelada e integralmente quitada.");
}
