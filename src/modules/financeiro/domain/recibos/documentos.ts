import { z } from "zod";
import { originalReciboSchema, referenciaReciboSchema } from "./modelo";
import { modeloTecnicoReciboAtual, type relatarLiberacaoModeloRecibo } from "./liberacao";
const id = z.uuid().transform((v) => v.toLowerCase());
const referencia = z.string().trim().min(1).max(160);
const parte = z.strictObject({
  tipo: z.enum(["PF", "PJ"]),
  nome: referencia,
  fonte: z.literal("declaracao_documental"),
  referenciaFonte: referencia,
});
export const consultarDocumentoReciboSchema = z.strictObject({ reciboId: id });
export const conferirDocumentoReciboSchema = z.union([
  consultarDocumentoReciboSchema,
  z.strictObject({ referencia: referenciaReciboSchema }),
]);
export const declararDocumentoReciboSchema = consultarDocumentoReciboSchema
  .extend({
    chavePedido: id,
    fonteConferida: z.string().regex(/^[a-f0-9]{64}$/),
    emitente: parte,
    pagador: parte,
    referenciaValidacaoProposta: referencia,
    confirmarDeclaracaoDeFontes: z.literal(true),
    alocacoes: z
      .array(
        z.strictObject({
          alocacaoId: id,
          referenciaFonte: referencia,
          profissionalIds: z
            .array(id)
            .min(1)
            .max(1000)
            .transform((v) => v.sort()),
        }),
      )
      .min(1)
      .max(20)
      .transform((v) => v.sort((a, b) => a.alocacaoId.localeCompare(b.alocacaoId))),
  })
  .superRefine((d, ctx) => {
    if (
      new Set(d.alocacoes.map((a) => a.alocacaoId)).size !== d.alocacoes.length ||
      d.alocacoes.some((a) => new Set(a.profissionalIds).size !== a.profissionalIds.length)
    )
      ctx.addIssue({ code: "custom", message: "Alocação ou profissional repetido." });
  });
export type DeclaracaoDocumentoRecibo = z.output<typeof declararDocumentoReciboSchema>;
export type FonteDocumentoRecibo = {
  origem: { clinicaId: string; reciboId: string; pagamentoId: string; referencia: string };
  emitidoEm: string;
  pagamento: {
    id: string;
    clinicaId: string;
    metodo: string;
    recebidoEm: string;
    valorCentavos: number;
  };
  alocacoes: {
    alocacaoId: string;
    clinicaId: string;
    pagamentoId: string;
    cobrancaId: string;
    valorCentavos: number;
    beneficiario: { pacienteId: string; nome: string };
    profissionais: { profissionalId: string; nome: string }[];
  }[];
};
export class ConflitoDocumentoRecibo extends Error {
  constructor(
    readonly codigo:
      | "FONTE"
      | "JA_DECLARADO"
      | "PEDIDO_DIVERGENTE"
      | "SEM_DOCUMENTO"
      | "ESTORNADO"
      | "INTEGRIDADE",
  ) {
    super("Não foi possível concluir o documento. Confira novamente a referência e suas fontes.");
  }
}
export function montarOriginalDocumentoRecibo(
  fonte: FonteDocumentoRecibo,
  d: DeclaracaoDocumentoRecibo,
) {
  if (fonte.origem.reciboId !== d.reciboId || fonte.alocacoes.length !== d.alocacoes.length)
    throw new ConflitoDocumentoRecibo("FONTE");
  return originalReciboSchema.parse({
    formato: modeloTecnicoReciboAtual.formatoOriginal,
    natureza: modeloTecnicoReciboAtual.natureza,
    origem: fonte.origem,
    emitidoEm: fonte.emitidoEm,
    pagamento: fonte.pagamento,
    modelo: {
      versao: modeloTecnicoReciboAtual.versaoModelo,
      decisao: modeloTecnicoReciboAtual.decisao,
      estado: modeloTecnicoReciboAtual.estadoDecisao,
      referenciaValidacaoProposta: d.referenciaValidacaoProposta,
      confirmarDeclaracaoDeFontes: true,
    },
    emitente: d.emitente,
    pagador: d.pagador,
    alocacoes: fonte.alocacoes.map((a) => {
      const declarada = d.alocacoes.find((v) => v.alocacaoId === a.alocacaoId);
      if (
        !declarada ||
        declarada.profissionalIds.join(",") !==
          a.profissionais
            .map((p) => p.profissionalId)
            .sort()
            .join(",")
      )
        throw new ConflitoDocumentoRecibo("FONTE");
      return {
        ...a,
        fonteProfissionais: {
          tipo: "vinculos_da_cobranca_conferidos",
          referenciaFonte: declarada.referenciaFonte,
        },
      };
    }),
  });
}
export type ConferenciaDocumentoRecibo = {
  liberacao: ReturnType<typeof relatarLiberacaoModeloRecibo>;
  fonte: FonteDocumentoRecibo;
  fonteConferida: string;
  podeDeclarar: boolean;
  reversoes?: {
    id: string;
    alocacaoId: string;
    cobrancaId: string;
    valorCentavos: number;
    criadoEm: string;
  }[];
  estorno: { id: string; clinicaId: string; pagamentoId: string; criadoEm: string } | null;
  documento: {
    id: string;
    criadoEm: string;
    original: z.output<typeof originalReciboSchema>;
  } | null;
  emissaoAutorizada: false;
  coberturaFiscal: false;
};
