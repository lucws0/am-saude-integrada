import { createHash } from "node:crypto";
import type { Prisma, PrismaClient } from "../../../../shared/database/generated/prisma/client";
import {
  autorizar,
  carregarSujeito,
  type Solicitante,
} from "../../../../shared/auth/policies/servidor";
import { AcessoNegado } from "../../../../shared/auth/policies/erros";
import { travarRazao, consultarSaldos } from "../recebiveis";
import { AuditoriaFinanceiraIndisponivel } from "../precos";
import { ConflitoFaturamentoSessao } from "../../domain/concluir-sessao/decisao";
import {
  conferirCancelamentoAvulsaSchema,
  aprovarCancelamentoAvulsaSchema,
  aplicarCancelamentoAvulsaSchema,
} from "../../domain/concluir-sessao/cancelamento-avulsa";
type Tx = Prisma.TransactionClient;
const hash = (d: unknown) => createHash("sha256").update(JSON.stringify(d)).digest("hex");
async function autorizarAdmin(tx: Tx, ator: Solicitante) {
  await autorizar(tx, ator, "financeiro", "alterar");
  if (!(await carregarSujeito(tx, ator)).perfis.includes("admin")) throw new AcessoNegado();
}
export async function prepararCancelamentoAvulsa(tx: Tx, ator: Solicitante) {
  await autorizarAdmin(tx, ator);
  await travarRazao(tx, ator.clinicaId);
  await autorizarAdmin(tx, ator);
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
/** Contexto comum de leitura. Não autoriza cancelamento nem devolução. */
export async function conferirContextoCancelamentoAvulsaNaTransacao(
  tx: Tx,
  ator: Solicitante,
  entrada: unknown,
) {
  const d = conferirCancelamentoAvulsaSchema.parse(entrada);
  await prepararCancelamentoAvulsa(tx, ator);
  const o = await tx.origemFaturamentoSessao.findFirst({
    where: { sessaoId: d.sessaoId, clinicaId: ator.clinicaId, tipo: "avulsa" },
    select: { cobrancaId: true },
  });
  if (!o?.cobrancaId) throw new AcessoNegado();
  await tx.$queryRaw`SELECT id FROM "Sessao" WHERE id=${d.sessaoId}::uuid AND "clinicaId"=${ator.clinicaId}::uuid FOR SHARE`;
  const s = await tx.sessao.findUniqueOrThrow({
    where: { id: d.sessaoId },
    select: { id: true, status: true, versao: true },
  });
  const c = await tx.cobranca.findFirstOrThrow({
    where: { id: o.cobrancaId, clinicaId: ator.clinicaId },
  });
  const comp = await tx.compensacaoOrigemAvulsa.findFirst({
    where: {
      sessaoId: s.id,
      clinicaId: ator.clinicaId,
      versaoSessao: s.versao,
      efeito: { in: ["retirar_cobertura", "manter_sem_cobertura"] },
    },
    select: { id: true },
  });
  if (!["faltou", "cancelado"].includes(s.status) || !comp)
    throw new ConflitoFaturamentoSessao(
      "Corrija a presença com compensação de cobertura antes de cancelar a dívida.",
    );
  if (await tx.cancelamentoCobranca.findUnique({ where: { cobrancaId: c.id } }))
    throw new ConflitoFaturamentoSessao("Cobrança já cancelada. Consulte o registro financeiro.");
  const { saldos, hoje } = await consultarSaldos(tx, ator, [c]);
  return {
    sessaoId: s.id,
    versaoSessao: s.versao,
    estado: s.status,
    compensacaoId: comp.id,
    cobranca: {
      id: c.id,
      brutoCentavos: c.brutoCentavos,
      descontoCentavos: c.descontoCentavos,
      liquidoCentavos: c.liquidoCentavos,
      ...saldos.get(c.id)!,
    },
    dataReferencia: hoje,
  };
}
/** Histórico de pagamento, mesmo já estornado, continua impedindo este cancelamento. */
export async function conferirCancelamentoAvulsaNaTransacao(
  tx: Tx,
  ator: Solicitante,
  entrada: unknown,
) {
  const contexto = await conferirContextoCancelamentoAvulsaNaTransacao(tx, ator, entrada);
  if (
    await tx.alocacaoPagamento.findFirst({
      where: { cobrancaId: contexto.cobranca.id },
      select: { id: true },
    })
  )
    throw new ConflitoFaturamentoSessao(
      "Cobrança com histórico de recebimento exige conferência de devolução específica.",
    );
  return contexto;
}
export function criarConferenciaCancelamentoAvulsa(banco: PrismaClient) {
  return (ator: Solicitante, entrada: unknown) =>
    banco.$transaction((tx) => conferirCancelamentoAvulsaNaTransacao(tx, ator, entrada), {
      timeout: 20000,
    });
}
export function criarAprovacaoCancelamentoAvulsa(banco: PrismaClient) {
  return (ator: Solicitante, entrada: unknown) => {
    const d = aprovarCancelamentoAvulsaSchema.parse(entrada),
      pedidoHash = hash(d);
    return banco.$transaction(
      async (tx) => {
        await prepararCancelamentoAvulsa(tx, ator);
        const anterior = await tx.aprovacaoCancelamentoAvulsa.findFirst({
          where: { clinicaId: ator.clinicaId, autorizadorId: ator.id, chavePedido: d.chavePedido },
        });
        if (anterior) {
          if (anterior.pedidoHash !== pedidoHash)
            throw new ConflitoFaturamentoSessao(
              "Pedido já utilizado com outra aprovação de cancelamento.",
            );
          return { id: anterior.id, reutilizado: true };
        }
        const c = await conferirCancelamentoAvulsaNaTransacao(tx, ator, { sessaoId: d.sessaoId });
        if (
          c.versaoSessao !== d.versaoSessao ||
          c.cobranca.liquidoCentavos !== d.valorConferidoCentavos
        )
          throw new ConflitoFaturamentoSessao(
            "Sessão ou valor diverge da conferência de cancelamento.",
          );
        const [folha] = await tx.$queryRaw<
          { id: string }[]
        >`SELECT a.id FROM "AprovacaoCancelamentoAvulsa" a WHERE a."sessaoId"=${d.sessaoId}::uuid AND a."versaoSessao"=${d.versaoSessao} AND a."clinicaId"=${ator.clinicaId}::uuid AND NOT EXISTS(SELECT 1 FROM "AprovacaoCancelamentoAvulsa" n WHERE n."anteriorId"=a.id)`;
        if ((folha?.id ?? null) !== (d.substituiId ?? null))
          throw new ConflitoFaturamentoSessao(
            "Aprovação atual exige substituição explícita da referência conferida.",
          );
        const { substituiId, ...dados } = d;
        const a = await tx.aprovacaoCancelamentoAvulsa.create({
          data: {
            ...dados,
            anteriorId: substituiId ?? null,
            clinicaId: ator.clinicaId,
            autorizadorId: ator.id,
            pedidoHash,
            cobrancaId: c.cobranca.id,
            compensacaoId: c.compensacaoId,
            estado: c.estado,
          },
        });
        await auditar(tx, ator, "aprovar_cancel_avulsa", a.id, "aplicar", d.chavePedido);
        return { id: a.id, reutilizado: false };
      },
      { timeout: 20000 },
    );
  };
}
export async function aplicarCancelamentoAvulsaNaTransacao(
  tx: Tx,
  ator: Solicitante,
  entrada: unknown,
) {
  const d = aplicarCancelamentoAvulsaSchema.parse(entrada),
    pedidoHash = hash(d);
  await prepararCancelamentoAvulsa(tx, ator);
  const anterior = await tx.cancelamentoOrigemAvulsa.findFirst({
    where: { clinicaId: ator.clinicaId, executorId: ator.id, chavePedido: d.chavePedido },
  });
  if (anterior) {
    if (anterior.pedidoHash !== pedidoHash)
      throw new ConflitoFaturamentoSessao("Pedido já utilizado com outro cancelamento avulso.");
    return { id: anterior.id, cobrancaId: anterior.cobrancaId, reutilizado: true };
  }
  const a = await tx.aprovacaoCancelamentoAvulsa.findFirst({
    where: { id: d.aprovacaoId, clinicaId: ator.clinicaId },
  });
  if (!a) throw new AcessoNegado();
  const c = await conferirCancelamentoAvulsaNaTransacao(tx, ator, { sessaoId: a.sessaoId });
  if (
    c.versaoSessao !== a.versaoSessao ||
    c.compensacaoId !== a.compensacaoId ||
    c.cobranca.id !== a.cobrancaId ||
    c.cobranca.liquidoCentavos !== a.valorConferidoCentavos ||
    c.estado !== a.estado ||
    (await tx.aprovacaoCancelamentoAvulsa.findFirst({
      where: { anteriorId: a.id },
      select: { id: true },
    })) ||
    (await tx.cancelamentoOrigemAvulsa.findUnique({
      where: { aprovacaoId: a.id },
      select: { id: true },
    }))
  )
    throw new ConflitoFaturamentoSessao(
      "Aprovação substituída, utilizada ou divergente do cancelamento atual.",
    );
  const [admin] = await tx.$queryRaw<
    { autorizado: boolean }[]
  >`SELECT admin_correcao_avulsa(${a.autorizadorId}::uuid,${ator.clinicaId}::uuid) AS autorizado`;
  if (!admin.autorizado)
    throw new ConflitoFaturamentoSessao(
      "Autorização de cancelamento revogada. Confira nova aprovação.",
    );
  if (
    await tx.cancelamentoCobranca.findFirst({
      where: { clinicaId: ator.clinicaId, autorId: ator.id, chavePedido: d.chavePedido },
      select: { id: true },
    })
  )
    throw new ConflitoFaturamentoSessao("Chave já utilizada em outro cancelamento financeiro.");
  const cancelamento = await tx.cancelamentoCobranca.create({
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
  const r = await tx.cancelamentoOrigemAvulsa.create({
    data: {
      clinicaId: ator.clinicaId,
      sessaoId: a.sessaoId,
      versaoSessao: a.versaoSessao,
      cobrancaId: a.cobrancaId,
      aprovacaoId: a.id,
      cancelamentoCobrancaId: cancelamento.id,
      executorId: ator.id,
      chavePedido: d.chavePedido,
      pedidoHash,
    },
  });
  await auditar(tx, ator, "cancelamento_avulsa", r.id, "aplicar", d.chavePedido);
  return { id: r.id, cobrancaId: r.cobrancaId, reutilizado: false };
}
export function criarCancelamentoAvulsa(banco: PrismaClient) {
  return (ator: Solicitante, entrada: unknown) =>
    banco.$transaction((tx) => aplicarCancelamentoAvulsaNaTransacao(tx, ator, entrada), {
      timeout: 20000,
    });
}
