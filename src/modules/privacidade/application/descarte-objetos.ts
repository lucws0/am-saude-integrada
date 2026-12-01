import { createHash } from "node:crypto";
import { z } from "zod";
import { chaveObjeto } from "../../../shared/storage/anexos";

/**
 * Descarte dos objetos cifrados cujas linhas já foram eliminadas e auditadas.
 * Executa FORA da transação: I/O de storage não permanece com transação aberta.
 * Nenhuma credencial, chave, hash de conteúdo ou MIME entra no relatório.
 */

const uuid = z.uuid();
export const tombstoneDescarteObjetosSchema = z
  .strictObject({
    clinicaId: uuid,
    solicitacaoId: uuid,
    anexosRemovidosIds: z
      .array(uuid)
      .min(1)
      // Limite do tombstone em memória; o limite de 50 da trilha cifrada vale só para envelope.
      .max(1000)
      .refine((ids) => new Set(ids).size === ids.length, "IDs repetidos no tombstone."),
  })
  .superRefine((t, ctx) => {
    // A chave derivada precisa seguir exatamente o formato aceito pelo storage real.
    for (const id of t.anexosRemovidosIds) {
      if (!/^privado\/[0-9a-f-]{36}\/[0-9a-f-]{36}$/.test(chaveObjeto(t.clinicaId, id))) {
        ctx.addIssue({ code: "custom", message: "Chave derivada fora do formato privado." });
        break;
      }
    }
  });

export type TombstoneDescarteObjetos = z.infer<typeof tombstoneDescarteObjetosSchema>;

export interface PortaDescarteObjetos {
  remover(chave: string): Promise<void | "removido" | "ausente">;
}

export type CodigoFalhaDescarte = "TOMBSTONE_INVALIDO" | "FALHA_REMOCAO" | "RESULTADO_INVALIDO";

export class FalhaDescarteObjetos extends Error {
  constructor(
    readonly codigo: CodigoFalhaDescarte,
    readonly indice?: number,
  ) {
    super("Falha no descarte de objetos privados.");
    this.name = "FalhaDescarteObjetos";
  }
}

/** Impressão do conjunto de IDs para correlação e deduplicação de auditoria. */
export const hashConjuntoDescarte = (ids: string[]) =>
  createHash("sha256")
    .update([...ids].sort().join("\n"))
    .digest("hex");

export interface RelatorioDescarteObjetos {
  formato: 1;
  escopo: "objetos_privados";
  solicitacaoId: string;
  previstos: number;
  removidos: number;
  ausentes: number;
  /** SHA-256 dos IDs ordenados: correlaciona a auditoria sem expor conteúdo. */
  hashConjunto: string;
}

/** Resultado registrado quando o storage falha após a eliminação transacional. */
export interface PendenciaDescarteObjetos {
  formato: 1;
  escopo: "objetos_privados";
  solicitacaoId: string;
  previstos: number;
  pendente: true;
}

export async function descartarObjetos(
  entrada: unknown,
  porta: PortaDescarteObjetos,
): Promise<RelatorioDescarteObjetos> {
  let tombstone: TombstoneDescarteObjetos;
  try {
    tombstone = tombstoneDescarteObjetosSchema.parse(entrada);
  } catch {
    // Não propaga mensagens do Zod: nenhum ID, chave ou segredo vaza ao chamador.
    throw new FalhaDescarteObjetos("TOMBSTONE_INVALIDO");
  }

  const ids = [...tombstone.anexosRemovidosIds].sort();
  let removidos = 0;
  let ausentes = 0;
  for (const [indice, id] of ids.entries()) {
    const chave = chaveObjeto(tombstone.clinicaId, id);
    let resultado: void | "removido" | "ausente";
    try {
      resultado = await porta.remover(chave);
    } catch {
      throw new FalhaDescarteObjetos("FALHA_REMOCAO", indice);
    }
    if (resultado === "ausente") ausentes += 1;
    else if (resultado === undefined || resultado === "removido") removidos += 1;
    else throw new FalhaDescarteObjetos("RESULTADO_INVALIDO", indice);
  }

  return {
    formato: 1,
    escopo: "objetos_privados",
    solicitacaoId: tombstone.solicitacaoId,
    previstos: ids.length,
    removidos,
    ausentes,
    hashConjunto: hashConjuntoDescarte(ids),
  };
}
