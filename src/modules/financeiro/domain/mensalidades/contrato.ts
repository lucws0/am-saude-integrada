import { z } from "zod";
import { centavosSchema } from "../precos";
const id = z.uuid().transform((v) => v.toLowerCase());
const data = z.iso
  .date()
  .refine((d) => d >= "1900-01-01" && d <= "9998-12-31", "Data fora do intervalo suportado.");
const competencia = z
  .string()
  .regex(/^(?:19\d{2}|[2-9]\d{3})-(?:0[1-9]|1[0-2])$/)
  .refine((m) => m <= "9998-12");
export class ConflitoMensalidade extends Error {}
function fimMes(m: string) {
  const [ano, numero] = m.split("-").map(Number);
  return `${m}-${String(new Date(Date.UTC(ano, numero, 0)).getUTCDate()).padStart(2, "0")}`;
}
export function ultimoDiaMes(mes: string) {
  return fimMes(competencia.parse(mes));
}
const vigencia = {
  iniciaEm: data.refine((d) => d.endsWith("-01"), "Início deve ser o primeiro dia do mês."),
  terminaEm: data.nullable(),
};
function fimValido(d: { iniciaEm: string; terminaEm: string | null }) {
  return (
    !d.terminaEm || (d.terminaEm >= d.iniciaEm && fimMes(d.terminaEm.slice(0, 7)) === d.terminaEm)
  );
}
const escopo = { pacienteId: id, profissionalId: id, servicoId: id };
const comerciais = {
  ...escopo,
  ...vigencia,
  valorMensalCentavos: centavosSchema.refine((v) => v > 0),
  diaVencimento: z.number().int().min(1).max(31),
};
export const criarMensalidadeSchema = z
  .strictObject({
    ...comerciais,
    chavePedido: id,
    pagador: z.discriminatedUnion("tipo", [
      z.strictObject({ tipo: z.literal("paciente"), pacienteId: id }),
      z.strictObject({ tipo: z.literal("responsavel"), responsavelId: id }),
    ]),
  })
  .refine(fimValido, "Fim deve ser o último dia de um mês da vigência.")
  .refine(
    (d) => d.pagador.tipo !== "paciente" || d.pagador.pacienteId === d.pacienteId,
    "Pagador deve ser o paciente titular.",
  );
export const contratoMensalidadeSchema = z
  .strictObject({ id, clinicaId: id, ...comerciais })
  .refine(fimValido, "Vigência inválida.");
export const encerrarMensalidadeSchema = z.strictObject({
  contratoId: id,
  chavePedido: id,
  encerraEm: data,
  motivo: z.enum(["solicitacao_paciente", "alteracao_contratual", "encerramento_atendimento"]),
});
export function conferirInicioMensalidade(iniciaEm: string, hoje: string) {
  data.parse(hoje);
  data.parse(iniciaEm);
  if (!iniciaEm.endsWith("-01") || iniciaEm <= ultimoDiaMes(hoje.slice(0, 7)))
    throw new ConflitoMensalidade("Contrato deve iniciar no primeiro dia de um mês futuro.");
}
export function conferirEncerramentoMensalidade(entrada: unknown) {
  const d = z
    .strictObject({ ...vigencia, encerraEm: data, hoje: data })
    .refine(fimValido)
    .parse(entrada);
  const anteriorInicio = new Date(`${d.iniciaEm}T12:00:00Z`);
  anteriorInicio.setUTCDate(anteriorInicio.getUTCDate() - 1);
  if (
    d.encerraEm !== ultimoDiaMes(d.encerraEm.slice(0, 7)) ||
    d.encerraEm < anteriorInicio.toISOString().slice(0, 10) ||
    (d.terminaEm && d.encerraEm > d.terminaEm) ||
    d.encerraEm < ultimoDiaMes(d.hoje.slice(0, 7))
  )
    throw new ConflitoMensalidade(
      "Encerre no fim do mês atual ou futuro, dentro da vigência, sem retroagir.",
    );
}
/** Projeção de cobertura/valor. Não emite dívida, não comprova quitação nem autoriza atendimento. */
export function projetarCompetenciaMensalidade(entrada: unknown) {
  const d = z
    .strictObject({
      contrato: contratoMensalidadeSchema,
      competencia,
      encerramentoEm: data.nullable(),
    })
    .parse(entrada);
  const c = d.contrato,
    inicio = `${d.competencia}-01`,
    fim = ultimoDiaMes(d.competencia);
  const anteriorInicio = new Date(`${c.iniciaEm}T12:00:00Z`);
  anteriorInicio.setUTCDate(anteriorInicio.getUTCDate() - 1);
  if (
    d.encerramentoEm &&
    (d.encerramentoEm < anteriorInicio.toISOString().slice(0, 10) ||
      d.encerramentoEm !== ultimoDiaMes(d.encerramentoEm.slice(0, 7)) ||
      (c.terminaEm && d.encerramentoEm > c.terminaEm))
  )
    throw new ConflitoMensalidade("Encerramento incompatível com o contrato.");
  const limite =
    c.terminaEm && d.encerramentoEm
      ? c.terminaEm < d.encerramentoEm
        ? c.terminaEm
        : d.encerramentoEm
      : (c.terminaEm ?? d.encerramentoEm);
  if (inicio < c.iniciaEm || (limite && inicio > limite)) return null;
  const dia = Math.min(c.diaVencimento, Number(fim.slice(-2)));
  return Object.freeze({
    contratoId: c.id,
    competencia: d.competencia,
    iniciaEm: inicio,
    terminaEm: fim,
    vencimento: `${d.competencia}-${String(dia).padStart(2, "0")}`,
    valorCentavos: c.valorMensalCentavos,
    proRata: false as const,
  });
}

export { competencia as competenciaMensalSchema };
