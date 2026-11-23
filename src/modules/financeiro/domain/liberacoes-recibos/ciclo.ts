import { z } from "zod";

const identificador = z
  .string()
  .trim()
  .min(1)
  .max(100)
  .regex(/^[a-z0-9][a-z0-9._-]*$/);
export const referenciaPrivadaSchema = z.strictObject({
  // Referência opaca ao repositório privado. Nunca URL, caminho local ou conteúdo do parecer.
  referencia: z.string().regex(/^privado:[A-Za-z0-9_-]{1,120}$/),
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
});
export const propostaSchema = z.strictObject({
  modeloId: identificador,
  versaoModelo: z.number().int().positive().max(100000),
  formatoOriginal: z.number().int().positive().max(100000),
  versaoRenderizador: z.number().int().positive().max(100000),
  fonte: z.literal("pagamento_alocado"),
  finalidade: z.literal("proposta_documental"),
  contratoProposto: referenciaPrivadaSchema,
});
const base = { chavePedido: z.uuid(), propostaId: z.uuid() };
export const comandoSchema = z.discriminatedUnion("acao", [
  z.strictObject({ ...base, acao: z.literal("preparar"), proposta: propostaSchema }),
  z.strictObject({
    ...base,
    acao: z.literal("analisar"),
    sequenciaEsperada: z.number().int().positive(),
  }),
  z.strictObject({
    ...base,
    acao: z.literal("evidencia"),
    sequenciaEsperada: z.number().int().positive(),
    decisao: z.enum(["D15", "D16"]),
    evidencia: referenciaPrivadaSchema,
  }),
  z.strictObject({
    ...base,
    acao: z.literal("revisar"),
    sequenciaEsperada: z.number().int().positive(),
    resultado: z.enum(["aprovado_tecnicamente", "rejeitado"]),
    evidencia: referenciaPrivadaSchema,
  }),
  z.strictObject({
    ...base,
    acao: z.literal("vigencia"),
    sequenciaEsperada: z.number().int().positive(),
    inicio: z.iso.datetime(),
    fim: z.iso.datetime(),
  }),
  z.strictObject({
    ...base,
    acao: z.literal("revogar"),
    sequenciaEsperada: z.number().int().positive(),
    evidencia: referenciaPrivadaSchema,
  }),
]);
export type ComandoLiberacao = z.infer<typeof comandoSchema>;
export type PropostaLiberacao = z.infer<typeof propostaSchema>;
export type EventoLiberacao = {
  id: string;
  propostaId: string;
  sequencia: number;
  atorId: string;
  criadoEm: Date;
  comando: ComandoLiberacao;
};
export class ConflitoLiberacao extends Error {
  constructor() {
    super("Pedido divergente, versão desatualizada ou transição não permitida.");
  }
}
export function projetarCiclo(eventos: readonly EventoLiberacao[], agora: Date = new Date()) {
  let estado = "preparado";
  let vigencia: { inicio: string; fim: string } | null = null;
  const evidencias: string[] = [];
  for (const evento of eventos) {
    const c = evento.comando;
    if (c.acao === "analisar") estado = "em_analise";
    if (c.acao === "evidencia") evidencias.push(c.decisao);
    if (c.acao === "revisar") estado = c.resultado;
    if (c.acao === "vigencia") {
      estado = "vigencia_tecnica";
      vigencia = { inicio: c.inicio, fim: c.fim };
    }
    if (c.acao === "revogar") estado = "revogado";
  }
  const c = eventos[0]?.comando;
  return {
    propostaId: eventos[0]?.propostaId ?? null,
    proposta: c?.acao === "preparar" ? c.proposta : null,
    sequencia: eventos.at(-1)?.sequencia ?? 0,
    estadoTecnico: estado,
    vigencia,
    vigenteTecnicamente:
      estado === "vigencia_tecnica" &&
      !!vigencia &&
      agora >= new Date(vigencia.inicio) &&
      agora < new Date(vigencia.fim),
    evidenciasRegistradas: [...new Set(evidencias)],
    estadoLiberacao: "pendente" as const,
    emissaoAutorizada: false as const,
    coberturaFiscal: false as const,
    impeditivos: [
      "D15_SEM_VALIDACAO_VERIFICAVEL",
      "D16_SEM_PARECER_VERIFICAVEL",
      "CONTRATO_DEFINITIVO_NAO_IMPLEMENTADO",
      "PREVIAS_NAO_CONVERTIVEIS",
    ],
  };
}
export function validarTransicao(eventos: readonly EventoLiberacao[], comando: ComandoLiberacao) {
  if (comando.acao === "preparar") {
    if (eventos.length) throw new ConflitoLiberacao();
    return;
  }
  const atual = projetarCiclo(eventos);
  if (!eventos.length || atual.sequencia !== comando.sequenciaEsperada)
    throw new ConflitoLiberacao();
  const permitidas: Record<string, string[]> = {
    analisar: ["preparado"],
    evidencia: ["em_analise"],
    revisar: ["em_analise"],
    vigencia: ["aprovado_tecnicamente"],
    revogar: ["preparado", "em_analise", "aprovado_tecnicamente", "vigencia_tecnica"],
  };
  if (!permitidas[comando.acao].includes(atual.estadoTecnico)) throw new ConflitoLiberacao();
  if (comando.acao === "vigencia" && new Date(comando.fim) <= new Date(comando.inicio))
    throw new ConflitoLiberacao();
}
/** Contrato conservador por fonte e versão. Nenhuma declaração do cliente concede autorização. */
export function autorizarDocumentoFuturo(eventos: readonly EventoLiberacao[], entrada: unknown) {
  const fonte = propostaSchema.parse(entrada);
  const atual = projetarCiclo(eventos);
  return {
    ...atual,
    fonteVersaoCorrespondente:
      !!atual.proposta &&
      JSON.stringify(propostaSchema.parse(atual.proposta)) === JSON.stringify(fonte),
    permitido: false as const,
  };
}
