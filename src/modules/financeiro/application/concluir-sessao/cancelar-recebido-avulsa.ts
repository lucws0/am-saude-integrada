import { createHash } from "node:crypto";
import type { Prisma, PrismaClient } from "../../../../shared/database/generated/prisma/client";
import type { Solicitante } from "../../../../shared/auth/policies/servidor";
import { AcessoNegado } from "../../../../shared/auth/policies/erros";
import { AuditoriaFinanceiraIndisponivel } from "../precos";
import { ConflitoFaturamentoSessao } from "../../domain/concluir-sessao/decisao";
import {
  aprovarCancelamentoRecebidoSchema,
  aplicarCancelamentoRecebidoSchema,
} from "../../domain/concluir-sessao/cancelamento-recebido";
import { prepararCancelamentoAvulsa } from "./cancelar-avulsa";
import { conferirRecebimentosAvulsaNaTransacao } from "./conferir-recebimentos-avulsa";
type Tx = Prisma.TransactionClient;
type Conferencia = Awaited<ReturnType<typeof conferirRecebimentosAvulsaNaTransacao>>;
const hash = (d: unknown) => createHash("sha256").update(JSON.stringify(d)).digest("hex");
function conciliar(
  q: Conferencia,
  linhas: { pagamentoId: string; disposicao: string; referencia: string }[],
) {
  if (
    q.classificacao !== "historico_totalmente_estornado" ||
    !q.pagamentos.length ||
    q.pagamentos.some((p) => p.revertidoPorAlocacaoCentavos > 0)
  )
    throw new ConflitoFaturamentoSessao(
      "Exige pagamentos exclusivos já estornados e conciliação própria. Pagamento ativo ou compartilhado permanece bloqueado.",
    );
  if (
    linhas.length !== q.pagamentos.length ||
    q.pagamentos.some((p) => !linhas.some((l) => l.pagamentoId === p.pagamentoId))
  )
    throw new ConflitoFaturamentoSessao(
      "Concilie exatamente todos os pagamentos da conferência atual.",
    );
  return linhas.map((l) => {
    const p = q.pagamentos.find((p) => p.pagamentoId === l.pagamentoId)!;
    if (!p.recibo || (p.estorno!.motivo === "devolucao" && l.disposicao !== "devolucao_declarada"))
      throw new ConflitoFaturamentoSessao(
        "Conciliação exige recibo e declaração compatível com o estorno de devolução.",
      );
    return { ...l, estornoId: p.estorno!.id, valorAlocadoCentavos: p.valorAlocadoCentavos };
  });
}
async function auditar(
  tx: Tx,
  ator: Solicitante,
  recurso: string,
  registroId: string,
  acao: string,
  correlacaoId: string,
) {
  try {
    await tx.eventoFinanceiro.create({
      data: { clinicaId: ator.clinicaId, atorId: ator.id, recurso, registroId, acao, correlacaoId },
    });
  } catch {
    throw new AuditoriaFinanceiraIndisponivel();
  }
}
export function criarAprovacaoCancelamentoRecebido(banco: PrismaClient) {
  return (ator: Solicitante, entrada: unknown) => {
    const d = aprovarCancelamentoRecebidoSchema.parse(entrada),
      pedidoHash = hash(d);
    return banco.$transaction(
      async (tx) => {
        await prepararCancelamentoAvulsa(tx, ator);
        const anterior = await tx.aprovacaoCancelamentoRecebido.findFirst({
          where: { clinicaId: ator.clinicaId, autorizadorId: ator.id, chavePedido: d.chavePedido },
        });
        if (anterior) {
          if (anterior.pedidoHash !== pedidoHash)
            throw new ConflitoFaturamentoSessao(
              "Pedido já utilizado com outra conciliação recebida.",
            );
          return { id: anterior.id, reutilizado: true };
        }
        const q = await conferirRecebimentosAvulsaNaTransacao(tx, ator, { sessaoId: d.sessaoId });
        if (
          q.assinaturaConferencia !== d.assinaturaConferida ||
          q.versaoSessao !== d.versaoSessao ||
          q.cobranca.liquidoCentavos !== d.valorConferidoCentavos
        )
          throw new ConflitoFaturamentoSessao(
            "Conferência, versão ou valor mudou. Confira novamente.",
          );
        const { substituiId, conciliacoes: declaracoes, ...dados } = d;
        const conciliacoes = conciliar(q, declaracoes);
        const [folha] = await tx.$queryRaw<
          { id: string }[]
        >`SELECT a.id FROM "AprovacaoCancelamentoRecebido" a WHERE a."sessaoId"=${d.sessaoId}::uuid AND a."versaoSessao"=${d.versaoSessao} AND a."clinicaId"=${ator.clinicaId}::uuid AND NOT EXISTS(SELECT 1 FROM "AprovacaoCancelamentoRecebido" n WHERE n."anteriorId"=a.id)`;
        if ((folha?.id ?? null) !== (d.substituiId ?? null))
          throw new ConflitoFaturamentoSessao(
            "Aprovação recebida exige substituição explícita da folha atual.",
          );
        const a = await tx.aprovacaoCancelamentoRecebido.create({
          data: {
            ...dados,
            anteriorId: substituiId ?? null,
            clinicaId: ator.clinicaId,
            autorizadorId: ator.id,
            pedidoHash,
            cobrancaId: q.cobranca.id,
            compensacaoId: q.compensacaoId,
            estado: q.estado,
            quantidadePagamentos: conciliacoes.length,
          },
        });
        await tx.conciliacaoPagamentoAvulsa.createMany({
          data: conciliacoes.map((c) => ({ ...c, aprovacaoId: a.id })),
        });
        await auditar(tx, ator, "aprov_cancel_recebida", a.id, "aplicar", d.chavePedido);
        return { id: a.id, reutilizado: false };
      },
      { timeout: 20000 },
    );
  };
}
export async function aplicarCancelamentoRecebidoNaTransacao(
  tx: Tx,
  ator: Solicitante,
  entrada: unknown,
) {
  const d = aplicarCancelamentoRecebidoSchema.parse(entrada),
    pedidoHash = hash(d);
  await prepararCancelamentoAvulsa(tx, ator);
  const anterior = await tx.cancelamentoRecebidoAvulsa.findFirst({
    where: { clinicaId: ator.clinicaId, executorId: ator.id, chavePedido: d.chavePedido },
  });
  if (anterior) {
    if (anterior.pedidoHash !== pedidoHash)
      throw new ConflitoFaturamentoSessao("Pedido já utilizado com outro cancelamento recebido.");
    return { id: anterior.id, cobrancaId: anterior.cobrancaId, reutilizado: true };
  }
  const a = await tx.aprovacaoCancelamentoRecebido.findFirst({
    where: { id: d.aprovacaoId, clinicaId: ator.clinicaId },
  });
  if (!a) throw new AcessoNegado();
  const q = await conferirRecebimentosAvulsaNaTransacao(tx, ator, { sessaoId: a.sessaoId });
  const linhas = await tx.conciliacaoPagamentoAvulsa.findMany({ where: { aprovacaoId: a.id } });
  const atuais = conciliar(q, linhas);
  if (
    q.versaoSessao !== a.versaoSessao ||
    q.estado !== a.estado ||
    q.compensacaoId !== a.compensacaoId ||
    q.cobranca.id !== a.cobrancaId ||
    q.cobranca.liquidoCentavos !== a.valorConferidoCentavos ||
    linhas.length !== a.quantidadePagamentos ||
    atuais.some(
      (p) =>
        !linhas.some(
          (l) =>
            l.pagamentoId === p.pagamentoId &&
            l.estornoId === p.estornoId &&
            l.valorAlocadoCentavos === p.valorAlocadoCentavos,
        ),
    ) ||
    (await tx.aprovacaoCancelamentoRecebido.findFirst({
      where: { anteriorId: a.id },
      select: { id: true },
    })) ||
    (await tx.cancelamentoRecebidoAvulsa.findUnique({
      where: { aprovacaoId: a.id },
      select: { id: true },
    }))
  )
    throw new ConflitoFaturamentoSessao(
      "Aprovação recebida substituída, utilizada ou divergente da conferência atual.",
    );
  const [admin] = await tx.$queryRaw<
    { autorizado: boolean }[]
  >`SELECT admin_correcao_avulsa(${a.autorizadorId}::uuid,${ator.clinicaId}::uuid) AS autorizado`;
  if (!admin.autorizado)
    throw new ConflitoFaturamentoSessao("Autorização recebida revogada. Exige nova aprovação.");
  if (
    await tx.cancelamentoCobranca.findFirst({
      where: { clinicaId: ator.clinicaId, autorId: ator.id, chavePedido: d.chavePedido },
      select: { id: true },
    })
  )
    throw new ConflitoFaturamentoSessao("Chave utilizada em outro cancelamento financeiro.");
  const c = await tx.cancelamentoCobranca.create({
    data: {
      clinicaId: ator.clinicaId,
      cobrancaId: a.cobrancaId,
      autorId: ator.id,
      chavePedido: d.chavePedido,
      pedidoHash,
      motivo: a.motivo,
    },
  });
  await auditar(tx, ator, "cobranca", a.cobrancaId, "cancelar", d.chavePedido);
  const r = await tx.cancelamentoRecebidoAvulsa.create({
    data: {
      clinicaId: ator.clinicaId,
      sessaoId: a.sessaoId,
      cobrancaId: a.cobrancaId,
      aprovacaoId: a.id,
      cancelamentoCobrancaId: c.id,
      executorId: ator.id,
      chavePedido: d.chavePedido,
      pedidoHash,
      versaoSessao: a.versaoSessao,
    },
  });
  await auditar(tx, ator, "cancel_avulsa_recebida", r.id, "aplicar", d.chavePedido);
  return { id: r.id, cobrancaId: r.cobrancaId, reutilizado: false };
}
export function criarCancelamentoRecebidoAvulsa(banco: PrismaClient) {
  return (ator: Solicitante, entrada: unknown) =>
    banco.$transaction((tx) => aplicarCancelamentoRecebidoNaTransacao(tx, ator, entrada), {
      timeout: 20000,
    });
}
