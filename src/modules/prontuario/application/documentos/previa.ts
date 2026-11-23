import { carregarFonteDocumento } from "./fonte";
import { randomUUID } from "node:crypto";
import type { Prisma, PrismaClient } from "../../../../shared/database/generated/prisma/client";
import type { Solicitante } from "../../../../shared/auth/policies/servidor";
import { AcessoNegado } from "../../../../shared/auth/policies/erros";
import { registrarEvento } from "../../../../shared/audit/eventos";
import { pedidoPreviaDocumentoSchema } from "../../domain/documentos/contratos";
import { gerarPreviaDocumentoClinico } from "./pdf";

/** A capacidade de prévia não concede emissão nem acesso a NotaPrivada. */
export function criarPreviaDocumentos(
  banco: PrismaClient,
  renderizar = gerarPreviaDocumentoClinico,
) {
  return async (ator: Solicitante, entrada: unknown) => {
    const d = pedidoPreviaDocumentoSchema.parse(entrada);
    const fonte = (tx: Prisma.TransactionClient) =>
      carregarFonteDocumento(tx, ator, d.recurso, d.registroId);
    const categoria = d.recurso === "registroPsicologico" ? "psicologia" : "fisioterapia";
    const inicial = await banco.$transaction(fonte);
    const bytes = await renderizar({
      formato: 1,
      id: randomUUID(),
      modelo: d.modelo,
      versaoModelo: 1,
      categoria,
      ...inicial.dados,
      emitidoEm: new Date().toISOString(),
      finalidade: d.finalidade,
      destinatario: d.destinatario,
      texto: d.texto,
    });
    // A geração acontece fora de transação. Revogação/alteração cadastral durante o I/O
    // invalida a entrega; auditoria precisa confirmar commit antes de retornar bytes.
    await banco.$transaction(async (tx) => {
      const atual = await fonte(tx);
      if (JSON.stringify(atual.dados) !== JSON.stringify(inicial.dados)) throw new AcessoNegado();
      await registrarEvento(tx, atual.escopo, d.registroId, randomUUID());
    });
    return bytes;
  };
}
