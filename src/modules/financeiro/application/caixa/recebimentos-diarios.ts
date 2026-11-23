import { z } from "zod";
import type { PrismaClient } from "../../../../shared/database/generated/prisma/client";
import { autorizar, type Solicitante } from "../../../../shared/auth/policies/servidor";
import { dataFinanceiraNoFuso } from "../../domain/cobrancas";
import { metodosPagamento } from "../../domain/pagamentos";
import { travarRazao } from "../recebiveis";

const consulta = z.strictObject({ data: z.iso.date().optional() });
type Metodo = (typeof metodosPagamento)[number];
type Movimento = {
  metodo: Metodo;
  recebido: bigint;
  estornado: bigint;
};

function centavosExatos(valor: bigint) {
  const numero = Number(valor);
  if (!Number.isSafeInteger(numero)) throw new Error("Total diário fora do intervalo suportado.");
  return numero;
}

/** Resume o razão de recebimentos. A contagem de dinheiro pertence ao fechamento do caixa. */
export function criarConsultaRecebimentosDiarios(banco: PrismaClient) {
  return (ator: Solicitante, entrada: unknown) =>
    banco.$transaction(
      async (tx) => {
        await autorizar(tx, ator, "financeiro", "ler");
        const filtro = consulta.parse(entrada);
        await travarRazao(tx, ator.clinicaId);
        await autorizar(tx, ator, "financeiro", "ler");
        const { fusoHorario } = await tx.clinica.findUniqueOrThrow({
          where: { id: ator.clinicaId },
          select: { fusoHorario: true },
        });
        const data = filtro.data ?? dataFinanceiraNoFuso(new Date(), fusoHorario);
        const linhas = await tx.$queryRaw<Movimento[]>`
        SELECT metodo, SUM(recebido)::bigint recebido, SUM(estornado)::bigint estornado
        FROM (
          SELECT p.metodo, p."valorCentavos" recebido, 0 estornado
          FROM "Pagamento" p
          WHERE p."clinicaId"=${ator.clinicaId}::uuid
            AND (p."recebidoEm" AT TIME ZONE ${fusoHorario})::date=${data}::date
          UNION ALL
          SELECT p.metodo, 0 recebido, p."valorCentavos" estornado
          FROM "EstornoPagamento" e
          JOIN "Pagamento" p ON p.id=e."pagamentoId" AND p."clinicaId"=e."clinicaId"
          WHERE e."clinicaId"=${ator.clinicaId}::uuid
            AND (e."criadoEm" AT TIME ZONE ${fusoHorario})::date=${data}::date
          UNION ALL
          SELECT p.metodo,0 recebido,r."valorCentavos" estornado
          FROM "ReversaoAlocacaoPagamento" r JOIN "Pagamento" p ON p.id=r."pagamentoId" AND p."clinicaId"=r."clinicaId"
          WHERE r."clinicaId"=${ator.clinicaId}::uuid AND (r."criadoEm" AT TIME ZONE ${fusoHorario})::date=${data}::date
        ) movimentos
        GROUP BY metodo`;

        const porMetodo = metodosPagamento.map((metodo) => {
          const linha = linhas.find((l) => l.metodo === metodo);
          const recebido = linha?.recebido ?? 0n;
          const estornado = linha?.estornado ?? 0n;
          return {
            metodo,
            recebidoCentavos: centavosExatos(recebido),
            estornadoCentavos: centavosExatos(estornado),
            liquidoCentavos: centavosExatos(recebido - estornado),
          };
        });
        return { data, fusoHorario, porMetodo };
      },
      { timeout: 20000 },
    );
}
