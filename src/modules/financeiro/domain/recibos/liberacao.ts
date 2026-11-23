import { z } from "zod";
import { originalReciboSchema } from "./modelo";

/** Registro técnico no código, não registro de homologação ou autorização fiscal.
 * Novas versões são acrescentadas sem editar a identidade das versões históricas.
 * Não existe parâmetro/env flag que transforme uma prévia em documento definitivo.
 */
export const catalogoModelosRecibo = Object.freeze([
  Object.freeze({
    id: "recibo-financeiro-interno-previa-v1",
    formatoOriginal: 1 as const,
    versaoModelo: 1,
    versaoRenderizador: 1,
    natureza: "recibo_financeiro_interno" as const,
    finalidade: "previa_interna" as const,
    decisao: "D-16" as const,
    estadoDecisao: "pendente_validacao" as const,
    emissaoAutorizada: false as const,
    coberturaFiscal: false as const,
  }),
]);
export const modeloTecnicoReciboAtual = catalogoModelosRecibo[0];
const consulta = z.strictObject({ original: originalReciboSchema.optional() });
type CodigoBloqueioRecibo =
  | "D16_PENDENTE"
  | "CONTRATO_DEFINITIVO_AUSENTE"
  | "LIBERACAO_VERIFICAVEL_AUSENTE"
  | "VERSAO_NAO_SUPORTADA";
type BloqueioRecibo = Readonly<{ codigo: CodigoBloqueioRecibo; descricao: string }>;
export class ModeloReciboNaoSuportado extends Error {
  constructor() {
    super("Versão técnica do modelo de recibo não suportada. O original foi preservado.");
    this.name = "ModeloReciboNaoSuportado";
  }
}
export class EmissaoDefinitivaReciboBloqueada extends Error {
  constructor() {
    super("Emissão definitiva bloqueada: D-16 e o contrato de liberação exigem validação real.");
    this.name = "EmissaoDefinitivaReciboBloqueada";
  }
}
export function exigirModeloReciboSuportado(entrada: unknown) {
  const original = originalReciboSchema.parse(entrada);
  const modelo = catalogoModelosRecibo.find(
    (m) =>
      m.formatoOriginal === original.formato &&
      m.versaoModelo === original.modelo.versao &&
      m.natureza === original.natureza,
  );
  if (!modelo) throw new ModeloReciboNaoSuportado();
  return modelo;
}

/** Relatório objetivo: não recebe parecer/estado de aprovação do chamador.
 * A presença de referência textual no original nunca remove um bloqueio.
 * A integridade/persistência do original é conferida pelo serviço, não por este relatório.
 */
export function relatarLiberacaoModeloRecibo(entrada: unknown = {}) {
  const { original } = consulta.parse(entrada);
  const modelo = original
    ? (catalogoModelosRecibo.find(
        (m) =>
          m.formatoOriginal === original.formato &&
          m.versaoModelo === original.modelo.versao &&
          m.natureza === original.natureza,
      ) ?? null)
    : null;
  const bloqueios: BloqueioRecibo[] = [
    Object.freeze({
      codigo: "D16_PENDENTE",
      descricao: "D-16 pendente de validação real por contabilidade, direção e jurídico.",
    }),
    Object.freeze({
      codigo: "CONTRATO_DEFINITIVO_AUSENTE",
      descricao: "Conteúdo, finalidade e obrigações do documento definitivo não foram aprovados.",
    }),
    Object.freeze({
      codigo: "LIBERACAO_VERIFICAVEL_AUSENTE",
      descricao:
        "Não há contrato implementado de parecer verificável, escopo, vigência e revogação da liberação.",
    }),
  ];
  if (original && !modelo)
    bloqueios.push(
      Object.freeze({
        codigo: "VERSAO_NAO_SUPORTADA",
        descricao:
          "A versão do original não está no catálogo técnico; não reinterpretar com a versão atual.",
      }),
    );
  return Object.freeze({
    formato: 1 as const,
    natureza: "relatorio_tecnico_bloqueios_recibo" as const,
    catalogo: catalogoModelosRecibo,
    versaoTecnicaAtual: modeloTecnicoReciboAtual.versaoModelo,
    original: original
      ? Object.freeze({
          formato: original.formato,
          versaoModelo: original.modelo.versao,
          referencia: original.origem.referencia,
        })
      : null,
    modeloTecnicoDoOriginal: modelo,
    modeloOriginalSuportado: original ? modelo !== null : null,
    bloqueios: Object.freeze(bloqueios),
    emissaoDefinitivaPermitida: false as const,
    emissaoAutorizada: false as const,
    coberturaFiscal: false as const,
  });
}
/** Guard sem caminho de aprovação automática. Aprovação humana futura exige outro contrato. */
export function exigirEmissaoDefinitivaRecibo(entrada: unknown = {}): never {
  relatarLiberacaoModeloRecibo(entrada);
  throw new EmissaoDefinitivaReciboBloqueada();
}
