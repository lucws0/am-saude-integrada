import { z } from "zod";
import { centavosSchema } from "./precos";
import { dataVencimentoSchema, pagadorCobrancaSchema } from "./cobrancas";
export class ConflitoCobranca extends Error {
  constructor(
    readonly codigo: "PEDIDO_DIVERGENTE" | "PRECO_ALTERADO" | "VALORES" | "CONTEXTO",
    mensagem: string,
  ) {
    super(mensagem);
  }
}
export const criarCobrancaSchema = z
  .strictObject({
    vinculoSessao: z
      .strictObject({
        eventoId: z.uuid().transform((v) => v.toLowerCase()),
        versaoSessao: z.number().int().min(2).max(2147483646),
        confirmarVinculo: z.literal(true),
      })
      .optional(),
    chavePedido: z.uuid(),
    pacienteId: z.uuid(),
    pagador: pagadorCobrancaSchema,
    vencimento: dataVencimentoSchema,
    desconto: z
      .strictObject({
        valorCentavos: centavosSchema.refine((v) => v > 0),
        motivo: z.enum(["acordo_comercial", "cortesia", "ajuste_contratual"]),
      })
      .nullable(),
    itens: z
      .array(
        z.strictObject({
          servicoId: z.uuid(),
          profissionalId: z.uuid(),
          instante: z.iso.datetime({ offset: true }).transform((v) => new Date(v).toISOString()),
          regraConferidaId: z.uuid(),
        }),
      )
      .min(1)
      .max(20),
  })
  .superRefine((d, c) => {
    if (d.vinculoSessao && d.itens.length !== 1)
      c.addIssue({
        code: "custom",
        path: ["itens"],
        message: "Uma cobrança avulsa vinculada deve ter um item e uma sessão.",
      });
    if (d.pagador.tipo === "paciente" && d.pagador.pacienteId !== d.pacienteId)
      c.addIssue({
        code: "custom",
        path: ["pagador"],
        message: "O paciente pagador deve ser o titular.",
      });
    const ids = d.itens.map((i) => `${i.servicoId}:${i.profissionalId}:${i.instante}`);
    if (new Set(ids).size !== ids.length)
      c.addIssue({
        code: "custom",
        path: ["itens"],
        message: "Há itens repetidos para o mesmo atendimento.",
      });
  });
