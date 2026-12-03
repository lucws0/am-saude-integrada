import { z } from "zod";
import { RRule } from "rrule";
import { dataValida } from "../../../pacientes/domain/datas";
import { ErroAgenda } from "../configuracao";

const data = z.string().refine((v) => dataValida(v) && v >= "1900-01-01" && v <= "2099-12-31");
export const regraSemanalSchema = z
  .strictObject({
    primeiraData: data,
    horario: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/),
    intervaloSemanas: z.number().int().min(1).max(12),
    quantidade: z.number().int().min(1).max(52),
    ate: data,
  })
  .refine(
    (v) =>
      v.ate >= v.primeiraData && Date.parse(v.ate) - Date.parse(v.primeiraData) <= 366 * 86400000,
    {
      path: ["ate"],
      message: "O término precisa estar entre a primeira data e os próximos 366 dias.",
    },
  );
export type RegraSemanal = z.infer<typeof regraSemanalSchema>;

function formatador(fuso: string) {
  try {
    return new Intl.DateTimeFormat("en-CA", {
      timeZone: fuso,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23",
    });
  } catch {
    throw new ErroAgenda(400, "FUSO_INVALIDO", "Configure um fuso IANA válido para a clínica.");
  }
}
function civilEmUtc(d: Date, fmt: Intl.DateTimeFormat) {
  const partes = fmt.formatToParts(d);
  const n = (tipo: Intl.DateTimeFormatPartTypes) =>
    Number(partes.find((p) => p.type === tipo)!.value);
  return Date.UTC(n("year"), n("month") - 1, n("day"), n("hour"), n("minute"), n("second"));
}
/** Conversão explícita: nenhum horário inexistente ou ambíguo é deslocado silenciosamente. */
export function instanteLocal(data: string, horario: string, fuso: string) {
  const fmt = formatador(fuso),
    alvo = Date.parse(`${data}T${horario}:00Z`);
  const offsets = new Set<number>();
  for (let h = -36; h <= 36; h += 6) {
    const instante = alvo + h * 3600000;
    offsets.add(civilEmUtc(new Date(instante), fmt) - instante);
  }
  const candidatos = [...offsets]
    .map((offset) => alvo - offset)
    .filter((t) => civilEmUtc(new Date(t), fmt) === alvo);
  if (candidatos.length !== 1)
    throw new ErroAgenda(
      400,
      "HORARIO_LOCAL_INVALIDO",
      `O horário ${data} às ${horario} é inexistente ou ambíguo no fuso da clínica. Escolha outro horário para a série.`,
    );
  return new Date(candidatos[0]);
}
/** Porta semanal. rrule expande datas civis; a conversão para instantes é sempre do servidor. */
export function expandirSemanal(entrada: unknown, fusoHorario: string) {
  const regra = regraSemanalSchema.parse(entrada);
  formatador(fusoHorario);
  const ocorrencias = new RRule({
    freq: RRule.WEEKLY,
    interval: regra.intervaloSemanas,
    dtstart: new Date(`${regra.primeiraData}T00:00:00Z`),
    count: regra.quantidade,
    until: new Date(`${regra.ate}T23:59:59Z`),
  })
    .all()
    .map((d) => {
      const data = d.toISOString().slice(0, 10);
      return {
        identidadeOriginal: `${data}T${regra.horario}`,
        data,
        inicio: instanteLocal(data, regra.horario, fusoHorario).toISOString(),
      };
    });
  return { regra, fusoHorario, ocorrencias };
}
