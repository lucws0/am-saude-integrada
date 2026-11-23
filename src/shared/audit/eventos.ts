import { z } from "zod";
import type { Prisma } from "../database/generated/prisma/client";
import { validarEscopo, type Escopo } from "../auth/policies/matriz";
import { contextoSchema } from "../crypto/campos";

export class AuditoriaIndisponivel extends Error {
  constructor() {
    super("Não foi possível registrar a operação clínica.");
    this.name = "AuditoriaIndisponivel";
  }
}
/** Lista fechada: sem texto livre, payload, nomes, diagnósticos, URLs ou chaves. */
export async function registrarEvento(
  tx: Prisma.TransactionClient,
  escopo: Escopo,
  registroId: string,
  correlacaoId: string,
  anexoId: string | null = null,
) {
  try {
    validarEscopo(escopo);
    const c = contextoSchema.parse({
      clinicaId: escopo.clinicaId,
      recurso: escopo.recurso,
      registroId,
      campo: "conteudoCifrado",
    });
    z.uuid().parse(correlacaoId);
    if (anexoId !== null) z.uuid().parse(anexoId);
    await tx.$executeRaw`INSERT INTO "EventoAuditoria" ("clinicaId", "atorId", recurso, "registroId", acao, "correlacaoId", "anexoId") VALUES (${c.clinicaId}::uuid, ${escopo.usuarioId}::uuid, ${c.recurso}, ${c.registroId}::uuid, ${escopo.acao}, ${correlacaoId}::uuid, ${anexoId}::uuid)`;
  } catch {
    throw new AuditoriaIndisponivel();
  }
}
