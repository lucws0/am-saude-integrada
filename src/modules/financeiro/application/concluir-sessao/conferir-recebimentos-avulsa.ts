import { createHash } from "node:crypto";
import type { Prisma, PrismaClient } from "../../../../shared/database/generated/prisma/client";
import type { Solicitante } from "../../../../shared/auth/policies/servidor";
import { ConflitoFaturamentoSessao } from "../../domain/concluir-sessao/decisao";
import { classificarRecebimentosAvulsa } from "../../domain/concluir-sessao/recebimentos-avulsa";
import { conferirContextoCancelamentoAvulsaNaTransacao } from "./cancelar-avulsa";

/** Leitura consistente sob o lock financeiro. Não aprova, estorna ou confirma devolução. */
export async function conferirRecebimentosAvulsaNaTransacao(
  tx: Prisma.TransactionClient,
  ator: Solicitante,
  entrada: unknown,
) {
  const contexto = await conferirContextoCancelamentoAvulsaNaTransacao(tx, ator, entrada);
  const linhas = await tx.$queryRaw<
    {
      pagamentoId: string;
      metodo: string;
      valorPagamentoCentavos: number;
      valorAlocadoCentavos: number;
      revertidoPorAlocacaoCentavos: bigint;
      recebidoEm: Date;
      quantidadeCobrancas: bigint;
      estornoId: string | null;
      estornoMotivo: string | null;
      estornadoEm: Date | null;
      reciboNumero: bigint | null;
    }[]
  >`SELECT p.id "pagamentoId", p.metodo, p."valorCentavos" "valorPagamentoCentavos",
    a."valorCentavos" "valorAlocadoCentavos", (SELECT COALESCE(sum(r."valorCentavos"),0)::bigint FROM "ReversaoAlocacaoPagamento" r WHERE r."alocacaoId"=a.id) "revertidoPorAlocacaoCentavos", p."recebidoEm",
    (SELECT count(*) FROM "AlocacaoPagamento" x WHERE x."pagamentoId"=p.id) "quantidadeCobrancas",
    e.id "estornoId", e.motivo "estornoMotivo", e."criadoEm" "estornadoEm", r.numero "reciboNumero"
    FROM "AlocacaoPagamento" a JOIN "Pagamento" p ON p.id=a."pagamentoId"
    LEFT JOIN "EstornoPagamento" e ON e."pagamentoId"=p.id AND e."clinicaId"=p."clinicaId"
    LEFT JOIN "ReciboPagamento" r ON r."pagamentoId"=p.id AND r."clinicaId"=p."clinicaId"
    WHERE a."cobrancaId"=${contexto.cobranca.id}::uuid AND p."clinicaId"=${ator.clinicaId}::uuid
    ORDER BY p.id LIMIT 101`;
  if (linhas.length > 100)
    throw new ConflitoFaturamentoSessao(
      "Histórico excede 100 pagamentos. Exige conciliação específica, sem conferência parcial.",
    );
  const pagamentos = linhas.map((p) => ({
    pagamentoId: p.pagamentoId,
    metodo: p.metodo,
    valorPagamentoCentavos: p.valorPagamentoCentavos,
    valorAlocadoCentavos: p.valorAlocadoCentavos,
    revertidoPorAlocacaoCentavos: Number(p.revertidoPorAlocacaoCentavos),
    recebidoLiquidoCentavos: p.estornoId
      ? 0
      : p.valorAlocadoCentavos - Number(p.revertidoPorAlocacaoCentavos),
    recebidoEm: p.recebidoEm.toISOString(),
    quantidadeCobrancas: Number(p.quantidadeCobrancas),
    recibo: p.reciboNumero === null ? null : `REC-${String(p.reciboNumero).padStart(8, "0")}`,
    estorno: p.estornoId
      ? { id: p.estornoId, motivo: p.estornoMotivo!, registradoEm: p.estornadoEm!.toISOString() }
      : null,
    devolucaoEfetiva: "nao_verificada" as const,
  }));
  const classificacao = classificarRecebimentosAvulsa(
    pagamentos.map((p) => ({ ...p, estornado: p.estorno !== null })),
  );
  const conferencia = {
    ...contexto,
    classificacao,
    pagamentos,
    valorAlocadoEstornadoCentavos: pagamentos.reduce(
      (total, p) => total + (p.estorno ? p.valorAlocadoCentavos : 0),
      0,
    ),
    permiteAplicar: false as const,
  };
  return {
    ...conferencia,
    assinaturaConferencia: createHash("sha256").update(JSON.stringify(conferencia)).digest("hex"),
  };
}

export function criarConferenciaRecebimentosAvulsa(banco: PrismaClient) {
  return (ator: Solicitante, entrada: unknown) =>
    banco.$transaction((tx) => conferirRecebimentosAvulsaNaTransacao(tx, ator, entrada), {
      timeout: 20000,
    });
}
