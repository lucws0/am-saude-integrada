import { z } from "zod";
import { trilhaContatosSchema } from "./trilha-contatos";
import {
  categoriasEliminacao,
  registroDescarteAnexosSchema,
  trilhaEliminacaoSchema,
} from "./trilha-eliminacao";
export { categoriasEliminacao, registroDescarteAnexosSchema };
export type { RegistroDescarteAnexos } from "./trilha-eliminacao";
const id = z.uuid().transform((v) => v.toLowerCase());
// Referências opacas a evidência privada; nunca texto clínico/documento/URL público.
export const referencia = z
  .string()
  .trim()
  .min(1)
  .max(160)
  .regex(/^[\p{L}\p{N} _.:/()-]+$/u);
export const categorias = [
  "cadastro",
  "contatos",
  "representacao",
  "clinico",
  "nota_privada",
  "financeiro",
  "anexos",
  "backups",
] as const;
export const categoria = z.enum(categorias);
const base = { chavePedido: id };
const revisao = { ...base, id, versao: z.number().int().positive().max(2147483646) };
export const comandoSchema = z.discriminatedUnion("acao", [
  z.strictObject({
    ...revisao,
    acao: z.literal("exportar_trilha_contatos"),
    comandoOrigemId: id,
  }),
  z.strictObject({
    ...revisao,
    acao: z.literal("importar_trilha_contatos"),
    categoria: z.literal("contatos"),
    decisao: z.literal("elegivel"),
    trilha: trilhaContatosSchema,
  }),
  z.strictObject({
    ...revisao,
    acao: z.literal("exportar_trilha_eliminacao"),
    categoria: z.enum(categoriasEliminacao),
    comandoOrigemId: id,
  }),
  z.strictObject({
    ...revisao,
    acao: z.literal("importar_trilha_eliminacao"),
    categoria: z.enum(categoriasEliminacao),
    decisao: z.literal("elegivel"),
    trilha: trilhaEliminacaoSchema,
  }),
  z.strictObject({
    ...base,
    acao: z.literal("criar"),
    pacienteId: id,
    tipo: z.enum(["acesso", "exportacao", "correcao", "restricao", "anonimizacao", "exclusao"]),
  }),
  z.strictObject({ ...revisao, acao: z.literal("verificar"), identidadeReferencia: referencia }),
  z.strictObject({
    ...revisao,
    acao: z.literal("analisar"),
    categoria,
    decisao: z.enum(["pendente", "conservar", "elegivel", "nao_aplicavel"]),
    exportacaoAprovada: z.boolean(),
    politicaReferencia: referencia,
    fundamentoReferencia: referencia,
  }),
  z.strictObject({
    ...revisao,
    acao: z.literal("bloquear"),
    categoria: z.enum(["todas", ...categorias]),
    estado: z.enum(["ativo", "revogado"]),
    fundamentoReferencia: referencia,
  }),
  z.strictObject({
    ...revisao,
    acao: z.literal("estado"),
    estado: z.enum(["aguardando_parecer", "indeferida", "cancelada"]),
    fundamentoReferencia: referencia,
  }),
  z.strictObject({ ...revisao, acao: z.literal("dry_run") }),
  z.strictObject({
    ...revisao,
    acao: z.literal("executar"),
    categoria,
    decisao: z.literal("elegivel"),
  }),
  z.strictObject({
    ...revisao,
    acao: z.literal("reaplicar_contatos"),
    categoria: z.literal("contatos"),
    decisao: z.literal("elegivel"),
    comandoOrigemId: id,
  }),
  z.strictObject({
    ...revisao,
    acao: z.literal("reaplicar_eliminacao"),
    categoria: z.enum(categoriasEliminacao),
    decisao: z.literal("elegivel"),
    comandoOrigemId: id,
  }),
  z.strictObject({
    ...revisao,
    acao: z.literal("exportar"),
    categorias: z
      .array(z.enum(["cadastro", "contatos", "representacao"]))
      .min(1)
      .max(3)
      .refine((v) => new Set(v).size === v.length)
      .transform((v) => v.sort()),
  }),
  z.strictObject({ ...revisao, acao: z.literal("revogar_exportacao"), exportacaoId: id }),
]);
export const consultaSchema = z.strictObject({ id });
export const downloadSchema = z.strictObject({ id, exportacaoId: id });
export class ConflitoPrivacidade extends Error {
  constructor(
    readonly codigo: string,
    mensagem = "Confira a versão, a identidade e as análises da solicitação.",
  ) {
    super(mensagem);
  }
}
export function configuracaoExportacao(
  env: Readonly<Record<string, string | undefined>> = process.env,
) {
  try {
    const minutos = z
      .string()
      .regex(/^[1-9]\d{0,3}$/)
      .transform(Number)
      .pipe(z.number().int().min(1).max(1440))
      .parse(env.AM_PRIVACIDADE_EXPORTACAO_TTL_MINUTOS);
    const politica = referencia.parse(env.AM_PRIVACIDADE_EXPORTACAO_POLITICA);
    return { minutos, politica };
  } catch {
    throw new Error("Configuração operacional de exportação indisponível.");
  }
}
export function avaliarDryRun(
  analises: { categoria: string; decisao: string }[],
  bloqueios: { categoria: string; estado: string }[],
) {
  return {
    executavel: false as const,
    executado: false as const,
    operacao: "dry_run" as const,
    bloqueios: [
      ...categorias
        .filter(
          (c) =>
            !analises.some(
              (a) => a.categoria === c && ["elegivel", "nao_aplicavel"].includes(a.decisao),
            ),
        )
        .map((c) => `retencao_nao_liberada:${c}`),
      ...bloqueios.filter((b) => b.estado === "ativo").map((b) => `bloqueio_legal:${b.categoria}`),
      "trilhas_snapshots_imutaveis",
      "executor_destrutivo_nao_autorizado",
      "preparacao_clinica_por_autor_pendente",
    ],
  };
}
