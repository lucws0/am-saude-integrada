import { z } from "zod";
import type { PrismaClient } from "../shared/database/generated/prisma/client";
import type { Solicitante } from "../shared/auth/policies/servidor";
import { executarConsumoConclusao } from "../modules/financeiro/application/concluir-sessao/consumir";
/** Uma clínica e um evento por transação; confirmação elimina reexecução após reinício. */
export function criarWorkerConclusoes(banco: PrismaClient) {
  return (ator: Solicitante, entrada: unknown) => {
    const d = z
      .strictObject({
        resolverMensalidades: z.boolean().default(false),
        emitirAvulsas: z.boolean().default(false),
      })
      .parse(entrada);
    return executarConsumoConclusao(banco, ator, async (tx) => {
      const [e] = await tx.$queryRaw<
        { id: string }[]
      >`SELECT e.id FROM "OutboxSessao" e JOIN "Sessao" s ON s.id=e."sessaoId" AND s."clinicaId"=e."clinicaId" LEFT JOIN "ProcessamentoConclusaoSessao" p ON p."eventoId"=e.id WHERE e."clinicaId"=${ator.clinicaId}::uuid AND (p.estado IS NULL OR p.estado<>'concluido' AND p."tentarApos"<=${new Date()}) ORDER BY e."criadoEm",e.id LIMIT 1`;
      return e
        ? {
            eventoId: e.id,
            resolucao: d.emitirAvulsas
              ? { tipo: "automacao_avulsa", resolverMensalidades: d.resolverMensalidades }
              : { tipo: d.resolverMensalidades ? "mensalidade" : "reconhecer" },
          }
        : null;
    });
  };
}
