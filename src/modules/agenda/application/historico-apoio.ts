import { z } from "zod";
import type { PrismaClient } from "../../../shared/database/generated/prisma/client";
import type { Solicitante } from "../../../shared/auth/policies/servidor";
import { carregarEspera } from "./apoio-comum";
import { carregarBloqueio } from "./bloqueios";
import { preferenciasEsperaSchema } from "../domain/apoio";
const resumo = z.object({
  preferencias: preferenciasEsperaSchema.optional(),
  status: z.string().max(12).optional(),
  prioridade: z.number().int().min(1).max(3).optional(),
  ativo: z.boolean().optional(),
  motivo: z.string().max(16).optional(),
});
const dados = z.object({
  antes: resumo.optional(),
  depois: resumo,
  motivo: z.string().max(200).optional(),
});
export function criarHistoricoApoio(banco: PrismaClient) {
  return async (ator: Solicitante, entrada: unknown) => {
    const d = z
      .strictObject({
        recurso: z.enum(["bloqueio", "espera"]),
        id: z.uuid(),
        antesVersao: z.number().int().positive().optional(),
      })
      .parse(entrada);
    return banco.$transaction(async (tx) => {
      if (d.recurso === "espera") await carregarEspera(tx, ator, d.id);
      else await carregarBloqueio(tx, ator, d.id);
      const rows = await tx.eventoApoioAgenda.findMany({
        where: {
          clinicaId: ator.clinicaId,
          recurso: d.recurso,
          registroId: d.id,
          ...(d.antesVersao ? { versao: { lt: d.antesVersao } } : {}),
        },
        orderBy: { versao: "desc" },
        take: 11,
        select: { id: true, versao: true, acao: true, dados: true, ocorridoEm: true },
      });
      return {
        antesVersao: rows.length > 10 ? rows[9].versao : null,
        itens: rows.slice(0, 10).map((e) => ({
          id: e.id,
          versao: e.versao,
          acao: e.acao,
          ocorridoEm: e.ocorridoEm.toISOString(),
          ...dados.parse(e.dados),
        })),
      };
    });
  };
}
export type HistoricoApoio = Awaited<ReturnType<ReturnType<typeof criarHistoricoApoio>>>;
