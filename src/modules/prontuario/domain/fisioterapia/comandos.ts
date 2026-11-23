import { z } from "zod";
import { adendoAvaliacaoSchema } from "./avaliacao";
import { conteudoFisioSchema, validarConteudoFisio } from "./acompanhamento";
const versao = z.number().int().positive().max(2147483646);
export const comandoAvaliacaoSchema = z
  .discriminatedUnion("acao", [
    z.strictObject({
      acao: z.literal("criar"),
      prontuarioId: z.uuid(),
      chavePedido: z.uuid(),
      tipo: z.enum(["avaliacao", "evolucao", "plano", "exercicios"]).default("avaliacao"),
      sessaoId: z.uuid().optional(),
      conteudo: conteudoFisioSchema,
    }),
    z.strictObject({
      acao: z.literal("editar"),
      registroId: z.uuid(),
      versao,
      conteudo: conteudoFisioSchema,
    }),
    z.strictObject({ acao: z.literal("finalizar"), registroId: z.uuid(), versao }),
    z.strictObject({
      acao: z.literal("adendo"),
      registroId: z.uuid(),
      chavePedido: z.uuid(),
      conteudo: adendoAvaliacaoSchema,
    }),
  ])
  .superRefine((d, c) => {
    if (d.acao !== "criar") return;
    if ((d.tipo === "evolucao") !== !!d.sessaoId)
      c.addIssue({
        code: "custom",
        path: ["sessaoId"],
        message: "Somente evolução exige sessão vinculada.",
      });
    try {
      validarConteudoFisio(d.tipo, d.conteudo);
    } catch (e) {
      if (e instanceof z.ZodError)
        for (const i of e.issues) c.addIssue({ ...i, path: ["conteudo", ...i.path] });
      else throw e;
    }
  });
export class ConflitoAvaliacao extends Error {
  constructor(
    readonly codigo:
      "VERSAO" | "FINALIZADO" | "PEDIDO_DIVERGENTE" | "ADENDO_INVALIDO" | "SESSAO_EVOLUIDA",
  ) {
    super(
      {
        VERSAO:
          "O registro foi alterado. Preserve seus campos e atualize antes de tentar novamente.",
        FINALIZADO: "Registro finalizado aceita somente adendo.",
        PEDIDO_DIVERGENTE:
          "Este pedido já foi usado com outros dados. Atualize antes de tentar novamente.",
        ADENDO_INVALIDO: "Adendo exige um registro clínico finalizado do próprio autor.",
        SESSAO_EVOLUIDA: "Esta sessão já possui uma evolução. Consulte o registro existente.",
      }[codigo],
    );
  }
}
