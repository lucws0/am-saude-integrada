import { z } from "zod";
import { ErroAgenda } from "./configuracao";
const motivo = z
  .string()
  .trim()
  .min(10)
  .max(300)
  .refine((v) => !/[\x00-\x1f\x7f]/.test(v), "Use apenas texto no motivo administrativo.");
const base = { chavePedido: z.uuid(), versao: z.number().int().min(1).max(2147483646) };
export const comandoSessaoSchema = z.discriminatedUnion("acao", [
  z.strictObject({
    ...base,
    acao: z.literal("alterar_status"),
    status: z.enum(["agendado", "confirmado", "compareceu", "faltou", "cancelado"]),
    motivo: motivo.optional(),
  }),
  z.strictObject({
    ...base,
    acao: z.literal("corrigir"),
    aprovacaoMensalId: z
      .uuid()
      .transform((v) => v.toLowerCase())
      .optional(),
    aprovacaoAvulsaId: z
      .uuid()
      .transform((v) => v.toLowerCase())
      .optional(),
    status: z.enum(["compareceu", "faltou", "cancelado"]),
    motivo,
  }),
  z.strictObject({
    ...base,
    acao: z.literal("remarcar"),
    motivo,
    destino: z.strictObject({
      inicio: z.iso.datetime({ offset: true }),
      duracaoMin: z.number().int().min(5).max(240).optional(),
      salaId: z.uuid().optional(),
      motivoExcecao: z.string().trim().min(10).max(200).optional(),
    }),
  }),
]);
export type ComandoSessao = z.infer<typeof comandoSessaoSchema>;
export function validarTransicao(
  s: { status: string; inicio: Date; fim: Date },
  d: { acao: string; status?: string; motivo?: string },
  admin: boolean,
  agora = new Date(),
) {
  const falhar = (m: string) => {
    throw new ErroAgenda(409, "TRANSICAO_INVALIDA", m);
  };
  if (
    !["alterar_status", "corrigir", "remarcar"].includes(d.acao) ||
    (d.acao !== "remarcar" &&
      !["agendado", "confirmado", "compareceu", "faltou", "cancelado"].includes(d.status ?? ""))
  )
    return falhar("Ação de sessão inválida.");
  const aberto = ["agendado", "confirmado"].includes(s.status);
  if (d.acao === "corrigir") {
    if (!admin)
      throw new ErroAgenda(
        403,
        "CORRECAO_RESTRITA",
        "Somente admin pode corrigir resultado finalizado.",
      );
    if (
      !["compareceu", "faltou"].includes(s.status) ||
      d.status === s.status ||
      !["compareceu", "faltou", "cancelado"].includes(d.status ?? "")
    )
      return falhar("Este resultado não permite essa correção.");
  } else {
    if (!aberto)
      return falhar("Sessão finalizada. Atualize os dados e confira as ações disponíveis.");
    if (d.acao === "remarcar") {
      if (s.inicio <= agora) return falhar("Somente sessões futuras podem ser remarcadas.");
      return;
    }
    if (d.status === s.status) return falhar("A sessão já está nesse status.");
    if (["agendado", "confirmado"].includes(d.status ?? "") && s.inicio <= agora)
      return falhar("Após o início, registre o resultado do atendimento.");
    if (d.status === "cancelado" && s.inicio <= agora && !admin)
      throw new ErroAgenda(
        403,
        "CANCELAMENTO_RESTRITO",
        "Cancelamento após o início exige admin e justificativa.",
      );
  }
  if (["compareceu", "faltou"].includes(d.status ?? "") && s.fim > agora)
    return falhar("Aguarde o fim do horário previsto para registrar o resultado.");
  if (
    (d.acao === "corrigir" || ["cancelado", "faltou", "agendado"].includes(d.status ?? "")) &&
    !motivo.safeParse(d.motivo).success
  )
    throw new ErroAgenda(
      400,
      "MOTIVO_OBRIGATORIO",
      "Informe um motivo administrativo com pelo menos dez caracteres.",
    );
}
export const rotulosAcao = {
  agendado: "Voltar para agendado",
  confirmado: "Confirmar sessão",
  compareceu: "Concluir — compareceu",
  faltou: "Registrar falta",
  cancelado: "Cancelar sessão",
} as const;
