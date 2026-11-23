import { z } from "zod";
import { centavosSchema, regraRepasseSchema } from "./precos";
const valores = { valorCentavos: centavosSchema, repasse: regraRepasseSchema };
export const comandoPrecoSchema = z
  .discriminatedUnion("acao", [
    z.strictObject({
      acao: z.literal("criar"),
      chavePedido: z.uuid(),
      servicoId: z.uuid(),
      profissionalId: z.uuid().nullable(),
      inicioEm: z.iso.datetime({ offset: true }),
      fimEm: z.iso.datetime({ offset: true }).nullable(),
      ...valores,
    }),
    z.strictObject({
      acao: z.literal("substituir"),
      chavePedido: z.uuid(),
      anteriorId: z.uuid(),
      versao: z.number().int().positive(),
      inicioEm: z.iso.datetime({ offset: true }),
      ...valores,
    }),
  ])
  .superRefine((d, c) => {
    if (d.acao === "criar" && d.fimEm && Date.parse(d.fimEm) <= Date.parse(d.inicioEm))
      c.addIssue({ code: "custom", path: ["fimEm"], message: "Fim deve ser posterior ao início." });
    if (d.repasse.tipo === "fixo" && d.repasse.valorCentavos > d.valorCentavos)
      c.addIssue({
        code: "custom",
        path: ["repasse"],
        message: "Repasse fixo não pode exceder o preço.",
      });
  });
export const consultaPrecoSchema = z.strictObject({
  servicoId: z.uuid(),
  profissionalId: z.uuid(),
  instante: z.iso.datetime({ offset: true }),
});
export class ConflitoPreco extends Error {
  constructor(
    readonly codigo: "SOBREPOSICAO" | "VERSAO" | "PEDIDO_DIVERGENTE" | "VIGENCIA",
    mensagem: string,
  ) {
    super(mensagem);
  }
}
