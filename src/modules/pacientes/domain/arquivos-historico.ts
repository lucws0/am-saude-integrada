import { z } from "zod";
import { normalizarNome } from "./paciente";
export const CLASSIFICACOES_ANEXO = {
  fisioterapia: "Clínico de fisioterapia",
  registroPsicologico: "Registro psicológico do autor",
  notaPrivada: "Nota privada de psicologia do autor",
} as const;
export const classificacaoAnexoSchema = z.enum([
  "fisioterapia",
  "registroPsicologico",
  "notaPrivada",
]);
export type ClassificacaoAnexo = z.infer<typeof classificacaoAnexoSchema>;
export const consultaAnexosSchema = z.strictObject({
  classificacao: classificacaoAnexoSchema.optional(),
  depois: z.uuid().optional(),
});
export const consultaHistoricoSchema = z
  .strictObject({
    depois: z.uuid().optional(),
    origem: z.enum(["cadastro", "agenda", "financeiro"]).optional(),
    fonte: z.enum(["cadastro", "agenda", "financeiro"]).optional(),
    busca: z.string().trim().max(80).optional(),
  })
  .refine(
    (v) => Boolean(v.depois) === Boolean(v.origem),
    "Informe o cursor completo do histórico.",
  );
export const TITULOS_HISTORICO = {
  salvar_contato: "Contato cadastrado ou atualizado",
  salvar_responsavel: "Versão de responsável registrada",
  salvar_plano: "Convênio ou plano registrado",
  inativar_contato: "Contato inativado",
  inativar_responsavel: "Responsável inativado",
  inativar_plano: "Convênio ou plano inativado",
  autorizar_excecao: "Exceção de representação registrada",
  revogar_excecao: "Exceção de representação revogada",
  criar_vinculo: "Vínculo assistencial criado",
  encerrar_vinculo: "Vínculo assistencial encerrado",
  registrar_consentimento: "Decisão de consentimento registrada",
  sessao_agendada: "Sessão agendada",
  sessao_confirmada: "Sessão confirmada",
  sessao_compareceu: "Comparecimento registrado",
  sessao_faltou: "Falta registrada",
  sessao_cancelada: "Sessão cancelada",
  sessao_remarcada: "Sessão remarcada",
  sessao_concluida: "Sessão concluída",
  cobranca_criada: "Cobrança registrada",
  pagamento_registrado: "Pagamento registrado",
  estorno_registrado: "Estorno registrado",
} as const;
export function codigosDaBuscaHistorico(busca: string) {
  const termo = normalizarNome(busca);
  if (!termo) return [];
  return Object.entries(TITULOS_HISTORICO)
    .filter(([codigo, titulo]) =>
      [titulo, codigo.replaceAll("_", " ")].some((texto) => normalizarNome(texto).includes(termo)),
    )
    .map(([codigo]) => codigo);
}
const base = {
  clinicaId: z.uuid(),
  pacienteId: z.uuid(),
  referenciaId: z.uuid(),
  eventoOrigemId: z.uuid(),
  ocorridoEm: z.iso.datetime({ offset: true }),
};
/** Entrada interna transacional dos futuros módulos; sem endpoint de escrita. */
export const eventoHistoricoSchema = z.discriminatedUnion("origem", [
  z.strictObject({
    ...base,
    origem: z.literal("agenda"),
    profissionalId: z.uuid(),
    codigo: z.enum([
      "sessao_agendada",
      "sessao_confirmada",
      "sessao_compareceu",
      "sessao_faltou",
      "sessao_cancelada",
      "sessao_remarcada",
      "sessao_concluida",
    ]),
  }),
  z.strictObject({
    ...base,
    origem: z.literal("financeiro"),
    codigo: z.enum(["cobranca_criada", "pagamento_registrado", "estorno_registrado"]),
  }),
]);
