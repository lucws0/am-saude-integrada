import { z } from "zod";
import { dataValida } from "../../pacientes/domain/datas";
const nome = (max: number) =>
  z
    .string()
    .trim()
    .min(2, "Informe um nome com pelo menos dois caracteres.")
    .max(max)
    .refine((v) => !/[\x00-\x1f\x7f]/.test(v), "Nome inválido.");
export const dataSchema = z.string().refine(dataValida, "Informe uma data válida.");
const janela = z
  .strictObject({
    inicio: z.number().int().min(0).max(1439),
    fim: z.number().int().min(1).max(1440),
  })
  .refine((v) => v.fim > v.inicio, "O fim deve ser posterior ao início.");
export const janelasSchema = z
  .array(janela)
  .max(8)
  .refine(
    (v) => !v.some((a, i) => v.some((b, j) => i < j && a.inicio < b.fim && b.inicio < a.fim)),
    "Janelas de horário não podem se sobrepor.",
  );
export const semanaSchema = z
  .array(
    z
      .strictObject({
        dia: z.number().int().min(0).max(6),
        inicio: z.number().int().min(0).max(1439),
        fim: z.number().int().min(1).max(1440),
      })
      .refine((v) => v.fim > v.inicio, "O fim deve ser posterior ao início."),
  )
  .max(28)
  .refine(
    (v) =>
      !v.some((a, i) =>
        v.some((b, j) => i < j && a.dia === b.dia && a.inicio < b.fim && b.inicio < a.fim),
      ),
    "Janelas do mesmo dia não podem se sobrepor.",
  );
export const servicoSchema = z.strictObject({
  nome: nome(100),
  especialidade: z.enum(["psicologia", "fisioterapia"]),
  modalidade: z.enum(["presencial", "online", "ambas"]),
  duracaoMin: z.number().int().min(5).max(240),
  ativo: z.boolean(),
});
const versao = z.number().int().min(0).max(2147483646);
const identidade = { id: z.uuid().optional(), versao };
export const configuracaoMutacaoSchema = z.discriminatedUnion("acao", [
  z
    .strictObject({ acao: z.literal("salvar_servico"), ...identidade, dados: servicoSchema })
    .refine(
      (v) => (v.id ? v.versao > 0 : v.versao === 0),
      "Informe a versão atual ou zero para novo cadastro.",
    ),
  z
    .strictObject({
      acao: z.literal("salvar_sala"),
      ...identidade,
      dados: z.strictObject({ nome: nome(80), ativo: z.boolean() }),
    })
    .refine(
      (v) => (v.id ? v.versao > 0 : v.versao === 0),
      "Informe a versão atual ou zero para novo cadastro.",
    ),
  z.strictObject({
    acao: z.literal("salvar_semana"),
    profissionalId: z.uuid(),
    versao,
    semana: semanaSchema,
  }),
  z.strictObject({
    acao: z.literal("salvar_excecao"),
    profissionalId: z.uuid(),
    versao,
    data: dataSchema,
    janelas: janelasSchema,
  }),
]);
export const listaConfiguracaoSchema = z.strictObject({
  tipo: z.enum(["servico", "sala", "profissional"]),
  depois: z.uuid().optional(),
});
export const periodoSchema = z
  .strictObject({ inicio: dataSchema, fim: dataSchema })
  .refine(
    (v) => v.fim >= v.inicio && (Date.parse(v.fim) - Date.parse(v.inicio)) / 86400000 <= 61,
    "Consulte até 62 dias por vez.",
  );
export const pedidoPreparacaoSchema = z.strictObject({
  profissionalId: z.uuid(),
  servicoId: z.uuid(),
  salaId: z.uuid().nullable().optional(),
  modalidade: z.enum(["presencial", "online"]),
  inicio: z.iso.datetime({ offset: true }),
  duracaoMin: z.number().int().min(5).max(240).optional(),
  motivoExcecao: z
    .string()
    .trim()
    .min(10)
    .max(200)
    .refine((v) => !/[\x00-\x1f\x7f]/.test(v))
    .optional(),
});
export class ErroAgenda extends Error {
  constructor(
    public status: number,
    public codigo: string,
    mensagem: string,
  ) {
    super(mensagem);
  }
}
export function minutosHorario(valor: string) {
  if (!/^\d{2}:\d{2}$/.test(valor)) throw new Error("Horário inválido.");
  const [h, m] = valor.split(":").map(Number);
  if (m > 59 || h > 24 || (h === 24 && m !== 0)) throw new Error("Horário inválido.");
  return h * 60 + m;
}
export const horarioMinutos = (v: number) =>
  `${String(Math.floor(v / 60)).padStart(2, "0")}:${String(v % 60).padStart(2, "0")}`;
