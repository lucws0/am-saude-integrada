import { z } from "zod";
import { dataSchema, pedidoPreparacaoSchema } from "./configuracao";
import { agendamentoSchema } from "./sessoes";
import { dataCivil } from "../../pacientes/domain/datas";
export const motivosBloqueio = {
  ausencia: "Ausência",
  reuniao: "Reunião",
  manutencao: "Manutenção",
  outro: "Outro compromisso",
} as const;
export const justificativaSchema = z
  .string()
  .trim()
  .min(10)
  .max(200)
  .refine((s) => !/[\x00-\x1f\x7f]/.test(s));
export const preferenciasEsperaSchema = z
  .strictObject({
    diasSemana: z
      .array(z.number().int().min(0).max(6))
      .min(1)
      .max(7)
      .refine((a) => new Set(a).size === a.length)
      .transform((a) => a.slice().sort()),
    inicioMin: z.number().int().min(0).max(1439),
    fimMin: z.number().int().min(1).max(1440),
    ate: dataSchema.optional(),
  })
  .refine((d) => d.fimMin > d.inicioMin, "O fim da preferência deve ser posterior ao início.");
const versao = z.number().int().min(1).max(2147483646);
const identidade = { id: z.uuid(), chavePedido: z.uuid(), versao };
export const criarBloqueioSchema = z
  .strictObject({
    chavePedido: z.uuid(),
    profissionalId: z.uuid().optional(),
    salaId: z.uuid().optional(),
    inicio: z.iso.datetime({ offset: true }),
    fim: z.iso.datetime({ offset: true }),
    motivo: z.enum(["ausencia", "reuniao", "manutencao", "outro"]),
  })
  .refine((d) => !!(d.profissionalId || d.salaId), "Escolha profissional, sala ou ambos.")
  .refine(
    (d) =>
      Date.parse(d.fim) > Date.parse(d.inicio) &&
      Date.parse(d.fim) - Date.parse(d.inicio) <= 31 * 86400000,
    "O bloqueio deve durar até 31 dias, com fim posterior ao início.",
  )
  .refine(
    (d) =>
      [d.inicio, d.fim].every((s) => {
        const v = new Date(s);
        return (
          !v.getUTCSeconds() &&
          !v.getUTCMilliseconds() &&
          !/\.\d*[1-9]\d*(?:Z|[+-]\d{2}:\d{2})$/.test(s)
        );
      }),
    "Use horários com precisão de minuto.",
  );
export const liberarBloqueioSchema = z.strictObject({ ...identidade, motivo: justificativaSchema });
export const criarEsperaSchema = z.strictObject({
  chavePedido: z.uuid(),
  pacienteId: z.uuid(),
  profissionalId: z.uuid(),
  servicoId: z.uuid(),
  modalidade: z.enum(["presencial", "online"]),
  prioridade: z.number().int().min(1).max(3),
  preferencias: preferenciasEsperaSchema,
});
export const alterarEsperaSchema = z
  .strictObject({
    ...identidade,
    status: z.enum(["aguardando", "contatado", "cancelado"]).optional(),
    prioridade: z.number().int().min(1).max(3).optional(),
    preferencias: preferenciasEsperaSchema.optional(),
    motivo: justificativaSchema,
  })
  .refine(
    (d) => d.status !== undefined || d.prioridade !== undefined || d.preferencias !== undefined,
    "Informe uma alteração.",
  );
export const converterEsperaSchema = z.strictObject({
  ...identidade,
  inicio: agendamentoSchema.shape.inicio,
  salaId: agendamentoSchema.shape.salaId,
  duracaoMin: pedidoPreparacaoSchema.shape.duracaoMin,
  linkTeleatendimento: agendamentoSchema.shape.linkTeleatendimento,
  motivoExcecao: pedidoPreparacaoSchema.shape.motivoExcecao,
  motivo: justificativaSchema,
});
export const listaEsperaSchema = z.strictObject({
  status: z
    .enum(["abertas", "todas", "aguardando", "contatado", "convertido", "cancelado"])
    .default("abertas"),
  depois: z.uuid().optional(),
});
export function cabeNaPreferencia(entrada: unknown, inicio: string, fim: string, fuso: string) {
  const p = preferenciasEsperaSchema.parse(entrada),
    a = new Date(inicio),
    b = new Date(fim),
    dia = dataCivil(a, fuso),
    diaFim = dataCivil(b, fuso);
  const minuto = (d: Date) => {
    const ps = new Intl.DateTimeFormat("en-GB", {
      timeZone: fuso,
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    }).formatToParts(d);
    return (
      Number(ps.find((p) => p.type === "hour")!.value) * 60 +
      Number(ps.find((p) => p.type === "minute")!.value)
    );
  };
  const fimMin =
    diaFim === dia
      ? minuto(b)
      : Date.parse(diaFim) - Date.parse(dia) === 86400000 && minuto(b) === 0
        ? 1440
        : -1;
  return (
    p.diasSemana.includes(new Date(dia + "T12:00:00Z").getUTCDay()) &&
    (!p.ate || dia <= p.ate) &&
    minuto(a) >= p.inicioMin &&
    fimMin > minuto(a) &&
    fimMin <= p.fimMin
  );
}
