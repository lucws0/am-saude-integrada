import { z } from "zod";
import { dataCivil, dataValida } from "../../pacientes/domain/datas";
export const statusAgenda = [
  "agendado",
  "confirmado",
  "compareceu",
  "faltou",
  "cancelado",
  "remarcado",
] as const;
export const consultaCalendarioSchema = z.strictObject({
  data: z
    .string()
    .refine(
      (v) => dataValida(v) && v >= "1900-01-01" && v <= "2099-12-31",
      "Informe uma data entre 1900 e 2099.",
    ),
  visao: z.enum(["dia", "semana"]),
  profissionalId: z.uuid().optional(),
  salaId: z.uuid().optional(),
  modalidade: z.enum(["presencial", "online"]).optional(),
  status: z.enum(statusAgenda).optional(),
  depois: z.uuid().optional(),
});
export type ConsultaCalendario = z.infer<typeof consultaCalendarioSchema>;
export function somarDias(data: string, n: number) {
  const d = new Date(data + "T12:00:00Z");
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
/** Primeiro instante do dia civil, inclusive em dias com transição de offset. */
export function inicioDia(data: string, fuso: string) {
  let a = Date.parse(data + "T00:00:00Z") - 36 * 3600000,
    b = a + 72 * 3600000;
  while (a < b) {
    const m = Math.floor((a + b) / 2);
    if (dataCivil(new Date(m), fuso) < data) a = m + 1;
    else b = m;
  }
  return new Date(a);
}
export function intervaloCalendario(data: string, visao: "dia" | "semana", fuso: string) {
  const dia = new Date(data + "T12:00:00Z").getUTCDay();
  const primeira = visao === "semana" ? somarDias(data, -((dia + 6) % 7)) : data;
  const dias = Array.from({ length: visao === "semana" ? 7 : 1 }, (_, i) => somarDias(primeira, i));
  return {
    dias,
    inicio: inicioDia(primeira, fuso),
    fim: inicioDia(somarDias(dias.at(-1)!, 1), fuso),
  };
}
export type ItemCalendario = {
  id: string;
  pacienteId: string;
  pacienteNome: string | null;
  profissionalId: string;
  profissionalNome: string;
  salaId: string | null;
  salaNome: string | null;
  servicoNome: string;
  inicio: string;
  fim: string;
  modalidade: string;
  status: string;
};
export type Calendario = {
  dias: string[];
  inicio: string;
  fim: string;
  fusoHorario: string;
  itens: ItemCalendario[];
  bloqueios?: {
    id: string;
    inicio: string;
    fim: string;
    motivo: string;
    profissionalNome: string | null;
    salaNome: string | null;
  }[];
  maisBloqueios?: boolean;
  depois: string | null;
};
