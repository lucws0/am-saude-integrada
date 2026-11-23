import { createHash } from "node:crypto";
import { z } from "zod";
const id = z.uuid().transform((v) => v.toLowerCase());
export const hashSchema = z.string().regex(/^[a-f0-9]{64}$/);
const centavos = z.number().int().min(0).max(2147483647);
export const consultaSchema = z.strictObject({ pacoteId: id });
export const solicitarSchema = z.strictObject({
  chavePedido: id,
  pacoteId: id,
  fonteHash: hashSchema,
  versaoAnterior: z.number().int().min(0).max(2147483646),
  valorSolicitadoCentavos: centavos,
  motivo: z.enum(["desistencia", "cancelamento_justificado", "revisao_contratual"]),
  referenciaParecer: z.string().trim().min(3).max(160),
  parecerHash: hashSchema,
  condicoes: z.string().trim().min(3).max(1000),
  confirmarSemEfeito: z.literal(true),
});
export const aprovarSchema = z.strictObject({
  chavePedido: id,
  pacoteId: id,
  propostaId: id,
  versao: z.number().int().positive().max(2147483647),
  fonteHash: hashSchema,
  propostaHash: hashSchema,
  referenciaConferida: z.string().trim().min(3).max(160),
  confirmarProposta: z.literal(true),
  confirmarSemEfeito: z.literal(true),
});
export class ConflitoRessarcimento extends Error {
  constructor(
    readonly codigo: string,
    mensagem: string,
  ) {
    super(mensagem);
  }
}
/** Chaves ordenadas recursivamente; datas devem chegar como ISO, sem relógio na fonte. */
export function hashConteudo(valor: unknown): string {
  function ordenar(v: unknown): unknown {
    if (Array.isArray(v)) return v.map(ordenar);
    if (v && typeof v === "object")
      return Object.fromEntries(
        Object.entries(v)
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([k, x]) => [k, ordenar(x)]),
      );
    return v;
  }
  return createHash("sha256")
    .update(JSON.stringify(ordenar(valor)))
    .digest("hex");
}
export function limitesRessarcimento(entrada: unknown) {
  const d = z
    .strictObject({
      liquidoVendaCentavos: centavos,
      recebidoNaoEstornadoCentavos: z.number().int().nonnegative().safe(),
      itensCobranca: z.number().int().positive(),
      reservadas: z.number().int().nonnegative(),
      historicoConsumo: z.boolean(),
      possuiRepasses: z.boolean(),
      cobrancaCancelada: z.boolean(),
    })
    .parse(entrada);
  const bloqueios = [
    {
      categoria: "comercial",
      codigo: "POLITICA_COMERCIAL_AUSENTE",
      motivo:
        "Falta política comercial versionada e aprovada para pacote usado. Parecer declarado não a substitui.",
    },
    {
      categoria: "integracao",
      codigo: "REVERSAO_POR_ALOCACAO_PENDENTE",
      motivo:
        "Execução depende do protocolo por sourceId, valor e conferência, com disponibilidade atual por alocação.",
    },
    {
      categoria: "financeiro",
      codigo: "AJUSTES_TRANSACIONAIS_PENDENTES",
      motivo:
        "Faltam ajustes integrados de recebimento, repasse, caixa e documento; aprovação desta proposta não os aplica.",
    },
  ];
  if (d.itensCobranca !== 1)
    bloqueios.push({
      categoria: "fonte",
      codigo: "RECEBIMENTO_COMPARTILHADO",
      motivo:
        "Sem atribuição por item conferida, recebimento da cobrança não é dinheiro disponível deste pacote.",
    });
  if (d.reservadas)
    bloqueios.push({
      categoria: "unidades",
      codigo: "RESERVAS_ATIVAS",
      motivo: "Reservas precisam de decisão própria antes de eventual encerramento de unidades.",
    });
  if (d.possuiRepasses)
    bloqueios.push({
      categoria: "repasse",
      codigo: "REPASSES_A_CONCILIAR",
      motivo:
        "Composições, apurações e liquidações existentes exigem compensação própria conferida.",
    });
  if (d.cobrancaCancelada)
    bloqueios.push({
      categoria: "fonte",
      codigo: "COBRANCA_CANCELADA",
      motivo: "Cobrança cancelada exige conciliação específica.",
    });
  return {
    tetoExternoCentavos:
      d.itensCobranca !== 1 || d.cobrancaCancelada
        ? 0
        : Math.min(d.liquidoVendaCentavos, d.recebidoNaoEstornadoCentavos),
    criterioTeto:
      "Limite externo do recebido não estornado, limitado ao líquido da venda exclusiva. Não deduz preço suposto das sessões e não determina direito de devolução.",
    tetoExecutavelCentavos: 0 as const,
    aplicavel: false as const,
    politicaComercial: "ausente" as const,
    historicoConsumo: d.historicoConsumo,
    bloqueios,
    distincao:
      "Devolver unidade recompõe cobertura de sessão. Devolver dinheiro exige reversão financeira por alocação. Nenhuma dessas ações ocorre nesta proposta.",
  };
}
export function conferirTeto(valor: number, teto: number) {
  if (!Number.isSafeInteger(valor) || valor < 0 || valor > teto)
    throw new ConflitoRessarcimento(
      "TETO_EXCEDIDO",
      "Valor solicitado excede o teto externo conferido.",
    );
}
