import { z } from "zod";
import { centavosSchema } from "../precos";
import { metodosPagamento } from "../pagamentos";

const id = z.uuid().transform((v) => v.toLowerCase());
const texto = z.string().trim().min(1).max(160);
const instante = z.iso.datetime({ offset: true }).transform((v) => new Date(v).toISOString());
const positivo = centavosSchema.refine((v) => v > 0);
const formatoReferenciaRecibo = /^REC-\d{8,19}$/;
/** Recebe a referência já existente; não consulta nem incrementa sequência. */
export const referenciaReciboSchema = z
  .string()
  .regex(formatoReferenciaRecibo)
  .refine((v) => {
    // Refinamentos podem executar mesmo após uma falha da regex no Zod.
    // Não converter referências inválidas ou UUIDs do fallback da consulta.
    if (!formatoReferenciaRecibo.test(v)) return false;
    const digitos = v.slice(4),
      n = BigInt(digitos);
    return n > 0n && n <= 9223372036854775807n && digitos === String(n).padStart(8, "0");
  }, "Referência REC existente inválida.");
const identidadeOrigem = z.strictObject({
  clinicaId: id,
  reciboId: id,
  pagamentoId: id,
  referencia: referenciaReciboSchema,
});
const parte = z.strictObject({
  tipo: z.enum(["PF", "PJ"]),
  nome: texto,
  fonte: z.literal("declaracao_documental"),
  referenciaFonte: texto,
});
const profissional = z.strictObject({ profissionalId: id, nome: texto });
const alocacao = z.strictObject({
  alocacaoId: id,
  clinicaId: id,
  pagamentoId: id,
  cobrancaId: id,
  valorCentavos: positivo,
  beneficiario: z.strictObject({ pacienteId: id, nome: texto }),
  fonteProfissionais: z.strictObject({
    tipo: z.literal("vinculos_da_cobranca_conferidos"),
    referenciaFonte: texto,
  }),
  profissionais: z.array(profissional).min(1).max(1000),
});

/** Proposta documental interna. Metadados declarados não aprovam D-16 nem autorizam emissão. */
export const originalReciboSchema = z
  .strictObject({
    formato: z.literal(1),
    natureza: z.literal("recibo_financeiro_interno"),
    origem: identidadeOrigem,
    emitidoEm: instante,
    pagamento: z.strictObject({
      id,
      clinicaId: id,
      metodo: z.enum(metodosPagamento),
      recebidoEm: instante,
      valorCentavos: positivo,
    }),
    modelo: z.strictObject({
      versao: z.number().int().min(1).max(2147483647),
      decisao: z.literal("D-16"),
      estado: z.literal("pendente_validacao"),
      referenciaValidacaoProposta: texto,
      confirmarDeclaracaoDeFontes: z.literal(true),
    }),
    emitente: parte,
    pagador: parte,
    alocacoes: z.array(alocacao).min(1).max(20),
  })
  .superRefine((d, ctx) => {
    const falha = (message: string) => ctx.addIssue({ code: "custom", message });
    if (d.pagamento.id !== d.origem.pagamentoId || d.pagamento.clinicaId !== d.origem.clinicaId)
      falha("Pagamento de outra origem.");
    if (Date.parse(d.emitidoEm) < Date.parse(d.pagamento.recebidoEm))
      falha("Emissão anterior ao recebimento.");
    const ids = new Set<string>(),
      cobrancas = new Set<string>();
    const pacientes = new Map<string, string>(),
      profissionais = new Map<string, string>();
    let soma = 0n;
    for (const a of d.alocacoes) {
      if (a.clinicaId !== d.origem.clinicaId || a.pagamentoId !== d.origem.pagamentoId)
        falha("Alocação de outra origem.");
      if (ids.has(a.alocacaoId) || cobrancas.has(a.cobrancaId))
        falha("Alocação ou cobrança repetida.");
      ids.add(a.alocacaoId);
      cobrancas.add(a.cobrancaId);
      const b = a.beneficiario;
      if (pacientes.has(b.pacienteId) && pacientes.get(b.pacienteId) !== b.nome)
        falha("Identificação divergente do beneficiário.");
      pacientes.set(b.pacienteId, b.nome);
      const locais = new Set<string>();
      for (const p of a.profissionais) {
        if (locais.has(p.profissionalId)) falha("Profissional repetido na cobrança.");
        locais.add(p.profissionalId);
        if (profissionais.has(p.profissionalId) && profissionais.get(p.profissionalId) !== p.nome)
          falha("Identificação divergente do profissional.");
        profissionais.set(p.profissionalId, p.nome);
      }
      soma += BigInt(a.valorCentavos);
    }
    if (soma !== BigInt(d.pagamento.valorCentavos)) falha("Alocações não conservam o pagamento.");
  });
export type OriginalRecibo = z.output<typeof originalReciboSchema>;
const consulta = z
  .strictObject({
    original: originalReciboSchema,
    origemConferida: identidadeOrigem,
    estorno: z
      .strictObject({
        id,
        clinicaId: id,
        pagamentoId: id,
        criadoEm: instante,
      })
      .nullable(),
  })
  .superRefine((d, ctx) => {
    const falha = (message: string) => ctx.addIssue({ code: "custom", message });
    for (const campo of Object.keys(d.origemConferida) as (keyof typeof d.origemConferida)[])
      if (d.origemConferida[campo] !== d.original.origem[campo])
        falha(`Origem divergente: ${campo}.`);
    if (d.estorno) {
      if (
        d.estorno.clinicaId !== d.original.origem.clinicaId ||
        d.estorno.pagamentoId !== d.original.origem.pagamentoId
      )
        falha("Estorno de outro pagamento/clínica.");
      if (Date.parse(d.estorno.criadoEm) < Date.parse(d.original.pagamento.recebidoEm))
        falha("Estorno anterior ao recebimento.");
    }
  });

type Imutavel<T> = T extends object ? { readonly [K in keyof T]: Imutavel<T[K]> } : T;
function congelar<T>(valor: T): Imutavel<T> {
  if (valor !== null && typeof valor === "object") {
    for (const filho of Object.values(valor)) congelar(filho);
    Object.freeze(valor);
  }
  return valor as Imutavel<T>;
}
/** Projeta o original preservado e seu estado atual; não emite documento nem substitui histórico. */
export function projetarModeloRecibo(entrada: unknown) {
  const d = consulta.parse(entrada);
  return congelar({
    original: d.original,
    situacao: d.estorno ? ("invalidado_por_estorno" as const) : ("sem_estorno_informado" as const),
    invalidacao: d.estorno,
    emissaoAutorizada: false as const,
    coberturaFiscal: false as const,
  });
}
