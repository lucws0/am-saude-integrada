import { z } from "zod";
import { calcularRepasseCentavos, centavosSchema, regraRepasseSchema } from "../precos";
import { competenciaMensalSchema } from "../mensalidades/contrato";
import { apurarRateioRepasse } from "./rateio";

// Mesmo contrato de UUID normalizado usado pelos demais domínios de repasse.
const id = z.uuid().transform((v) => v.toLowerCase());
const versao = z.number().int().min(1).max(2147483647);
const referencia = z.string().trim().min(1).max(160);
export const origemCondicoesMensaisSchema = z.strictObject({
  modalidade: z.literal("mensalidade"),
  clinicaId: id,
  contratoId: id,
  competenciaId: id,
  competencia: competenciaMensalSchema,
  cobrancaId: id,
  itemCobrancaId: id,
  profissionalContratadoId: id,
  servicoId: id,
  valorMensalCentavos: centavosSchema.refine((v) => v > 0),
});

/** Declaração futura, sem autenticação, autorização ou aprovação comercial implícita. */
export const condicoesMensaisSchema = z
  .strictObject({
    formato: z.literal(1),
    origem: origemCondicoesMensaisSchema,
    versao,
    referenciaValidacao: referencia,
    confirmarDeclaracaoAdministrativa: z.literal(true),
    quantidade: z.number().int().min(1).max(1000),
    orcamento: z.strictObject({
      fonte: z.literal("declaracao_administrativa_mensal"),
      referenciaFonte: referencia,
      criterio: z.literal("regra_sobre_base_mensal_total"),
      baseTotalCentavos: centavosSchema,
      regra: regraRepasseSchema,
      comissaoTotalCentavos: centavosSchema,
    }),
  })
  .superRefine((d, ctx) => {
    const o = d.orcamento;
    if (o.baseTotalCentavos !== d.origem.valorMensalCentavos)
      ctx.addIssue({ code: "custom", message: "Base deve preservar o valor mensal integral." });
    if (o.comissaoTotalCentavos > o.baseTotalCentavos)
      ctx.addIssue({ code: "custom", message: "Comissão excede a base mensal." });
    if (o.regra.tipo === "fixo" && o.regra.valorCentavos > o.baseTotalCentavos) {
      ctx.addIssue({ code: "custom", message: "Regra fixa excede a base mensal." });
    } else if (calcularRepasseCentavos(o.baseTotalCentavos, o.regra) !== o.comissaoTotalCentavos) {
      ctx.addIssue({ code: "custom", message: "Orçamento diverge da regra mensal declarada." });
    }
  });
export type CondicoesMensais = z.output<typeof condicoesMensaisSchema>;

const unidade = z.strictObject({
  id,
  ordem: z.number().int().min(1).max(1000),
  sessaoId: id.nullable(),
  versaoSessao: versao.nullable(),
  profissionalId: id.nullable(),
  baseCentavos: centavosSchema,
  comissaoCentavos: centavosSchema,
  elegivel: z.boolean(),
});

export const composicaoCondicoesMensaisSchema = z
  .strictObject({
    condicoes: condicoesMensaisSchema,
    origemConferida: origemCondicoesMensaisSchema,
    politicaId: id,
    versaoPolitica: versao,
    metodoRateio: z.literal("maiores_medias_v1"),
    recebidoCentavos: centavosSchema,
    unidades: z.array(unidade).min(1).max(1000),
  })
  .superRefine((d, ctx) => {
    const falha = (message: string) => ctx.addIssue({ code: "custom", message });
    const c = d.condicoes;
    for (const campo of Object.keys(c.origem) as (keyof typeof c.origem)[])
      if (c.origem[campo] !== d.origemConferida[campo])
        falha(`Origem conferida divergente: ${campo}.`);
    if (d.unidades.length !== c.quantidade) falha("Composição deve cobrir toda a quantidade.");
    const ids = new Set<string>(),
      ordens = new Set<number>(),
      sessoes = new Set<string>();
    let base = 0n,
      comissao = 0n;
    for (const u of d.unidades) {
      if (ids.has(u.id) || ordens.has(u.ordem) || (u.sessaoId && sessoes.has(u.sessaoId)))
        falha("Unidade, ordem ou sessão repetida.");
      ids.add(u.id);
      ordens.add(u.ordem);
      if (u.sessaoId) sessoes.add(u.sessaoId);
      if (u.ordem > c.quantidade) falha("Ordem fora da quantidade declarada.");
      if (u.comissaoCentavos > u.baseCentavos) falha("Comissão da unidade excede sua base.");
      if (u.sessaoId === null) {
        if (u.versaoSessao !== null || u.profissionalId !== null || u.elegivel)
          falha("Unidade sem uso deve permanecer sem vínculo e inelegível.");
      } else if (u.versaoSessao === null || u.profissionalId !== c.origem.profissionalContratadoId)
        falha("Sessão exige versão e o profissional contratado.");
      base += BigInt(u.baseCentavos);
      comissao += BigInt(u.comissaoCentavos);
    }
    if (base !== BigInt(c.orcamento.baseTotalCentavos)) falha("Soma das bases inconsistente.");
    if (comissao !== BigInt(c.orcamento.comissaoTotalCentavos))
      falha("Soma das comissões inconsistente.");
    if (d.recebidoCentavos > c.orcamento.baseTotalCentavos)
      falha("Recebimento excede a base mensal.");
  });

/** Simula uma posição completa a partir de zero; não registra movimento financeiro. */
export function calcularComposicaoMensal(entrada: unknown) {
  const d = composicaoCondicoesMensaisSchema.parse(entrada);
  const c = d.condicoes;
  return apurarRateioRepasse({
    clinicaId: c.origem.clinicaId,
    cobrancaId: c.origem.cobrancaId,
    modalidade: "mensalidade",
    politicaId: d.politicaId,
    versaoPolitica: d.versaoPolitica,
    metodoRateio: d.metodoRateio,
    baseTotalCentavos: c.orcamento.baseTotalCentavos,
    comissaoTotalCentavos: c.orcamento.comissaoTotalCentavos,
    recebidoAnteriorCentavos: 0,
    recebidoAtualCentavos: d.recebidoCentavos,
    unidades: d.unidades.map((u) => ({
      id: u.id,
      profissionalId: u.profissionalId,
      baseCentavos: u.baseCentavos,
      comissaoCentavos: u.comissaoCentavos,
      elegivelAnterior: false,
      elegivelAtual: u.elegivel,
    })),
  });
}
