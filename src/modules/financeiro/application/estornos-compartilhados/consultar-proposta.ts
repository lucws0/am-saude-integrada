import { z } from "zod";
import type { PrismaClient } from "../../../../shared/database/generated/prisma/client";
import {
  autorizar,
  carregarSujeito,
  type Solicitante,
} from "../../../../shared/auth/policies/servidor";
import { AcessoNegado } from "../../../../shared/auth/policies/erros";
import { travarRazao } from "../recebiveis";
export function consultarPropostaEstornoCompartilhado(
  banco: PrismaClient,
  ator: Solicitante,
  entrada: unknown,
) {
  const d = z.strictObject({ id: z.uuid() }).parse(entrada);
  return banco.$transaction(async (tx) => {
    async function acesso() {
      await autorizar(tx, ator, "financeiro", "ler");
      if (
        !(await carregarSujeito(tx, ator)).perfis.some((p) => p === "admin" || p === "financeiro")
      )
        throw new AcessoNegado();
    }
    await acesso();
    await travarRazao(tx, ator.clinicaId);
    await acesso();
    const [p] = await tx.$queryRaw<
      {
        id: string;
        pagamentoId: string;
        versao: number;
        estado: string;
        plano: {
          totalCentavos: number;
          itens: { alocacaoId: string; cobrancaId: string; valorCentavos: number }[];
        };
      }[]
    >`SELECT id,"pagamentoId",versao,estado,plano FROM "PropostaEstornoCompartilhado" WHERE id=${d.id}::uuid AND "clinicaId"=${ator.clinicaId}::uuid`;
    if (!p) throw new AcessoNegado();
    return p;
  });
}
