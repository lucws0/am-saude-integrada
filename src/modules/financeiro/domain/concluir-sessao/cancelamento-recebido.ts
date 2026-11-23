import { z } from "zod";
import { centavosSchema } from "../precos";
const uuid = z.uuid().transform((v) => v.toLowerCase());
const conciliacao = z.strictObject({
  pagamentoId: uuid,
  disposicao: z.enum(["devolucao_declarada", "sem_movimentacao_declarada"]),
  referencia: z
    .string()
    .trim()
    .min(3)
    .max(80)
    .regex(/^[A-Za-z0-9][A-Za-z0-9._:/-]*$/),
});
export const aprovarCancelamentoRecebidoSchema = z
  .strictObject({
    chavePedido: uuid,
    substituiId: uuid.optional(),
    sessaoId: uuid,
    versaoSessao: z.number().int().min(3).max(2147483646),
    valorConferidoCentavos: centavosSchema,
    assinaturaConferida: z.string().regex(/^[a-f0-9]{64}$/),
    motivo: z.enum(["erro_emissao", "solicitacao_paciente", "desistencia"]),
    confirmarCancelamento: z.literal(true),
    confirmarConciliacao: z.literal(true),
    conciliacoes: z.array(conciliacao).min(1).max(100),
  })
  .superRefine((d, c) => {
    if (new Set(d.conciliacoes.map((p) => p.pagamentoId)).size !== d.conciliacoes.length)
      c.addIssue({
        code: "custom",
        path: ["conciliacoes"],
        message: "Um pagamento não pode aparecer duas vezes.",
      });
  })
  .transform((d) => ({
    ...d,
    conciliacoes: [...d.conciliacoes].sort((a, b) => a.pagamentoId.localeCompare(b.pagamentoId)),
  }));
export const aplicarCancelamentoRecebidoSchema = z.strictObject({
  chavePedido: uuid,
  aprovacaoId: uuid,
  confirmarCancelamento: z.literal(true),
});
