import type { PrismaClient } from "../../../../shared/database/generated/prisma/client";
import type { Solicitante } from "../../../../shared/auth/policies/servidor";
import { AcessoNegado } from "../../../../shared/auth/policies/erros";
/** Metadado da própria conta; nunca retorna envelope, contador ou hashes. */
export function criarConsultaEstadoMfa(banco: Pick<PrismaClient, "$transaction">) {
  return {
    conferir(ator: Solicitante) {
      return banco.$transaction(async (tx) => {
        if (
          !(await tx.usuario.findFirst({
            where: {
              id: ator.id,
              clinicaId: ator.clinicaId,
              ativo: true,
              desativadoEm: null,
              clinica: { ativa: true },
            },
            select: { id: true },
          }))
        )
          throw new AcessoNegado();
        const r = await tx.mfaNativo.findUnique({
          where: { clinicaId_usuarioId: { clinicaId: ator.clinicaId, usuarioId: ator.id } },
          select: { estado: true },
        });
        const estado = r?.estado;
        return {
          ativo:
            !!estado &&
            typeof estado === "object" &&
            !Array.isArray(estado) &&
            estado.ativo === true,
        };
      });
    },
  };
}
