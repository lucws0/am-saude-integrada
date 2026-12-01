import { z } from "zod";
import { dataValida } from "./datas";
import { responsavelPacienteSchema, excecaoRepresentacaoSchema } from "./complementos";
export { dataValida } from "./datas";
export const normalizarNome = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLocaleLowerCase("pt-BR")
    .replace(/\s+/g, " ")
    .trim();
/**
 * Marcador irreversível da anonimização administrativa. O `CHECK` de `Paciente.situacao`
 * só aceita `ativo`/`arquivado`; o marcador vive no nome normalizado, que é substituído
 * por um valor fixo sem chave nem mapa de volta.
 */
export const NOME_ANONIMIZADO = "ANONIMIZADO";
export const ehAnonimizado = (p: { nome?: string | null; nomeBusca?: string | null }) =>
  p.nome === NOME_ANONIMIZADO || p.nomeBusca === NOME_ANONIMIZADO;

export function cpfValido(valor: string) {
  if (!/^(\d{11}|\d{3}\.\d{3}\.\d{3}-\d{2})$/.test(valor)) return false;
  const d = valor.replace(/\D/g, "");
  if (/^(\d)\1{10}$/.test(d)) return false;
  for (const n of [9, 10]) {
    const soma = Array.from(d.slice(0, n)).reduce((s, v, i) => s + Number(v) * (n + 1 - i), 0);
    const resto = (soma * 10) % 11;
    if ((resto === 10 ? 0 : resto) !== Number(d[n])) return false;
  }
  return true;
}
const texto = (max: number) =>
  z
    .string()
    .trim()
    .max(max, `Use até ${max} caracteres.`)
    .refine((s) => !/[\x00-\x1f\x7f]/.test(s), "Não use caracteres de controle.")
    .transform((s) => s || null)
    .nullable()
    .optional()
    .transform((s) => s ?? null);
const nome = z
  .string()
  .trim()
  .min(2, "Informe o nome completo.")
  .max(150, "Use até 150 caracteres.")
  .refine((s) => !/[\x00-\x1f\x7f]/.test(s), "Não use caracteres de controle.")
  .transform((s) => s.normalize("NFC").replace(/\s+/g, " "));
const dados = {
  nome,
  nomeSocial: texto(150),
  nascimento: z.string().refine(dataValida, "Informe uma data de nascimento válida."),
  documento: texto(14)
    .refine((s) => s === null || cpfValido(s), "CPF inválido.")
    .transform((s) => s?.replace(/\D/g, "") ?? null),
  telefone: texto(24)
    .refine(
      (s) =>
        s === null ||
        (/^\+?[\d ()-]+$/.test(s) &&
          s.replace(/\D/g, "").length >= 8 &&
          s.replace(/\D/g, "").length <= 15),
      "Telefone inválido.",
    )
    .transform((s) => s?.replace(/[ ()-]/g, "") ?? null),
  email: texto(254)
    .refine((s) => s === null || z.email().safeParse(s).success, "E-mail inválido.")
    .transform((s) => s?.toLowerCase() ?? null),
  logradouro: texto(150),
  numero: texto(20),
  complemento: texto(80),
  bairro: texto(80),
  cidade: texto(80),
  uf: texto(2)
    .transform((s) => s?.toUpperCase() ?? null)
    .refine(
      (s) =>
        s === null ||
        [
          "AC",
          "AL",
          "AP",
          "AM",
          "BA",
          "CE",
          "DF",
          "ES",
          "GO",
          "MA",
          "MT",
          "MS",
          "MG",
          "PA",
          "PB",
          "PR",
          "PE",
          "PI",
          "RJ",
          "RN",
          "RS",
          "RO",
          "RR",
          "SC",
          "SP",
          "SE",
          "TO",
        ].includes(s),
      "UF inválida.",
    ),
  cep: texto(9)
    .refine((s) => s === null || /^\d{5}-?\d{3}$/.test(s), "CEP inválido.")
    .transform((s) => s?.replace("-", "") ?? null),
  confirmarDuplicidade: z.boolean().default(false),
};
export const criarPacienteSchema = z
  .strictObject({
    ...dados,
    responsavelInicial: responsavelPacienteSchema.optional(),
    excecaoInicial: excecaoRepresentacaoSchema.optional(),
  })
  .refine(
    (v) => !(v.responsavelInicial && v.excecaoInicial),
    "Escolha responsável ou exceção inicial.",
  );
export const editarPacienteSchema = z.strictObject({
  ...dados,
  versao: z.number().int().positive(),
});
export const arquivarPacienteSchema = z.strictObject({
  versao: z.number().int().positive(),
  arquivar: z.boolean(),
});
export const buscaPacienteSchema = z.strictObject({
  termo: z.string().trim().max(100).default(""),
  situacao: z.enum(["ativo", "arquivado", "anonimizado", "todos"]).default("ativo"),
  depois: z.uuid().optional(),
});
export class ConflitoPaciente extends Error {
  constructor(
    public codigo:
      | "PACIENTE_ANONIMIZADO"
      | "CPF_DUPLICADO"
      | "DUPLICIDADE_POSSIVEL"
      | "VERSAO_DESATUALIZADA"
      | "VINCULO_SOBREPOSTO",
  ) {
    super(
      codigo === "PACIENTE_ANONIMIZADO"
        ? "Este cadastro foi anonimizado e não pode mais ser editado ou reativado."
        : codigo === "VINCULO_SOBREPOSTO"
          ? "Já existe vínculo deste profissional em parte do intervalo. Confira o histórico."
          : codigo === "CPF_DUPLICADO"
            ? "Este CPF já está cadastrado. Localize o cadastro existente, inclusive nos arquivados."
            : codigo === "DUPLICIDADE_POSSIVEL"
              ? "Existe cadastro com o mesmo nome e nascimento. Revise a busca antes de confirmar outro cadastro."
              : "Este cadastro foi alterado por outra pessoa. Reabra o paciente antes de salvar novamente.",
    );
  }
}
export class PacienteNaoEncontrado extends Error {
  constructor() {
    super("Paciente não encontrado.");
  }
}
