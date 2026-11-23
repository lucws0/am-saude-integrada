import { createHash } from "node:crypto";
import type {
  Prisma,
  PrismaClient,
  LiquidacaoRepasse,
} from "../../../../shared/database/generated/prisma/client";
import { autorizar, type Solicitante } from "../../../../shared/auth/policies/servidor";
import { AcessoNegado } from "../../../../shared/auth/policies/erros";
import { travarRazao } from "../recebiveis";
import { AuditoriaFinanceiraIndisponivel } from "../precos";
import { criarDespesaNaTransacao, liquidarDespesaNaTransacao } from "../caixa/despesas";
import { dataFinanceiraNoFuso } from "../../domain/cobrancas";
import { planejarLiquidacaoRepasse } from "../../domain/repasses/liquidacao";
import {
  profissionaisLiquidacaoRepasseSchema,
  conferirLiquidacaoRepasseSchema,
  registrarLiquidacaoRepasseSchema,
  historicoLiquidacoesRepasseSchema,
  ConflitoLiquidacaoRepasse,
} from "../../domain/repasses/comandos-liquidacao";
type Tx = Prisma.TransactionClient;
type SaldoBanco = {
  posicoes: Prisma.JsonValue;
  itens: Prisma.JsonValue;
  creditos: bigint;
  ajustes: bigint;
  liquido: bigint;
  assinatura: string;
  anteriorId: string | null;
  versaoAnterior: number;
  quantidade: number;
  incompativel: boolean;
  desatualizada: boolean;
};
function publica(l: LiquidacaoRepasse) {
  return {
    id: l.id,
    profissionalId: l.profissionalId,
    versao: l.versao,
    anteriorId: l.anteriorId,
    itens: l.itens,
    creditosCentavos: Number(l.creditosCentavos),
    ajustesNegativosCentavos: Number(l.ajustesNegativosCentavos),
    valorCentavos: l.valorCentavos,
    referenciaConferencia: l.referenciaConferencia,
    motivoCompensacao: l.motivoCompensacao,
    despesaId: l.despesaId,
    liquidacaoDespesaId: l.liquidacaoDespesaId,
    metodo: l.metodo,
    liquidadoEm: l.liquidadoEm?.toISOString() ?? null,
    criadoEm: l.criadoEm.toISOString(),
  };
}
async function preparar(tx: Tx, ator: Solicitante, acao: "ler" | "criar") {
  await autorizar(tx, ator, "financeiro", acao);
  await travarRazao(tx, ator.clinicaId);
  await autorizar(tx, ator, "financeiro", acao);
}
async function profissional(tx: Tx, ator: Solicitante, id: string) {
  const p = await tx.profissional.findFirst({
    where: { id, clinicaId: ator.clinicaId },
    select: { id: true, nome: true },
  });
  if (!p) throw new AcessoNegado();
  return p;
}
async function conferirNaTransacao(tx: Tx, ator: Solicitante, profissionalId: string) {
  const p = await profissional(tx, ator, profissionalId);
  const [saldo] = await tx.$queryRaw<
    SaldoBanco[]
  >`SELECT * FROM saldo_liquidacao_repasse(${ator.clinicaId}::uuid,${profissionalId}::uuid)`;
  if (saldo.quantidade > 1000)
    throw new ConflitoLiquidacaoRepasse(
      "LIMITE_COMPOSICAO",
      "Há mais de mil posições pendentes; a composição exige tratamento específico.",
    );
  const plano = planejarLiquidacaoRepasse({
    clinicaId: ator.clinicaId,
    profissionalId,
    posicoes: saldo.posicoes,
  });
  if (
    BigInt(plano.creditosCentavos) !== saldo.creditos ||
    BigInt(plano.ajustesNegativosCentavos) !== saldo.ajustes ||
    BigInt(plano.saldoLiquidoCentavos) !== saldo.liquido
  )
    throw new ConflitoLiquidacaoRepasse(
      "CONFERENCIA",
      "A composição exige nova conferência antes de liquidar.",
    );
  return {
    profissional: p,
    plano,
    assinaturaConferencia: saldo.assinatura,
    anteriorId: saldo.anteriorId,
    versaoAnterior: saldo.versaoAnterior,
  };
}
export function criarGestaoLiquidacoesRepasse(banco: PrismaClient) {
  return {
    profissionais: (ator: Solicitante, entrada: unknown) =>
      banco.$transaction(async (tx) => {
        await autorizar(tx, ator, "financeiro", "ler");
        const d = profissionaisLiquidacaoRepasseSchema.parse(entrada);
        if (
          d.depois &&
          !(await tx.profissional.findFirst({
            where: { id: d.depois, clinicaId: ator.clinicaId },
            select: { id: true },
          }))
        )
          throw new AcessoNegado();
        const linhas = await tx.profissional.findMany({
          where: { clinicaId: ator.clinicaId, ...(d.depois ? { id: { gt: d.depois } } : {}) },
          select: { id: true, nome: true, ativo: true },
          orderBy: { id: "asc" },
          take: 21,
        });
        const itens = linhas.slice(0, 20);
        return { itens, proximo: linhas.length > 20 ? itens.at(-1)!.id : null };
      }),
    conferir: (ator: Solicitante, entrada: unknown) =>
      banco.$transaction(
        async (tx) => {
          await autorizar(tx, ator, "financeiro", "ler");
          const d = conferirLiquidacaoRepasseSchema.parse(entrada);
          await preparar(tx, ator, "ler");
          return conferirNaTransacao(tx, ator, d.profissionalId);
        },
        { timeout: 20000 },
      ),
    registrar: (ator: Solicitante, entrada: unknown) =>
      banco.$transaction(
        async (tx) => {
          await autorizar(tx, ator, "financeiro", "criar");
          const d = registrarLiquidacaoRepasseSchema.parse(entrada);
          await preparar(tx, ator, "criar");
          const pedidoHash = createHash("sha256").update(JSON.stringify(d)).digest("hex");
          const existente = await tx.liquidacaoRepasse.findUnique({
            where: {
              clinicaId_autorId_chavePedido: {
                clinicaId: ator.clinicaId,
                autorId: ator.id,
                chavePedido: d.chavePedido,
              },
            },
          });
          if (existente) {
            if (existente.pedidoHash !== pedidoHash)
              throw new ConflitoLiquidacaoRepasse(
                "PEDIDO_DIVERGENTE",
                "A solicitação já foi usada com outros dados.",
              );
            return { ...publica(existente), reutilizado: true };
          }
          const c = await conferirNaTransacao(tx, ator, d.profissionalId),
            plano = c.plano;
          if (d.anteriorId !== c.anteriorId || d.assinaturaConferida !== c.assinaturaConferencia)
            throw new ConflitoLiquidacaoRepasse(
              "CONFERENCIA",
              "O saldo ou a liquidação anterior mudou. Confira novamente.",
            );
          if (
            !["a_pagar", "compensacao_necessaria", "compensacao_sem_pagamento"].includes(
              plano.estado,
            )
          )
            throw new ConflitoLiquidacaoRepasse(
              "SALDO",
              "O saldo não permite registrar esta liquidação.",
            );
          if (plano.exigeConfirmacaoCompensacao !== !!d.compensacao)
            throw new ConflitoLiquidacaoRepasse(
              "COMPENSACAO",
              "Confira e confirme explicitamente os ajustes da compensação.",
            );
          const valor = plano.pagamentoPrevistoCentavos!;
          if (valor > 0 !== !!d.pagamento)
            throw new ConflitoLiquidacaoRepasse(
              "PAGAMENTO",
              "O pagamento declarado deve corresponder ao desembolso previsto.",
            );
          let despesaId: string | null = null,
            liquidacaoDespesaId: string | null = null;
          if (d.pagamento) {
            const [{ futuro }] = await tx.$queryRaw<
              { futuro: boolean }[]
            >`SELECT ${d.pagamento.liquidadoEm}::timestamptz>clock_timestamp() futuro`;
            if (futuro)
              throw new ConflitoLiquidacaoRepasse("DATA", "A liquidação não pode estar no futuro.");
            const clinica = await tx.clinica.findUniqueOrThrow({
              where: { id: ator.clinicaId },
              select: { fusoHorario: true },
            });
            const despesa = await criarDespesaNaTransacao(tx, ator, {
              chavePedido: d.chavePedido,
              descricao: "Repasse profissional",
              favorecidoNome: c.profissional.nome,
              valorCentavos: valor,
              vencimento: dataFinanceiraNoFuso(
                new Date(d.pagamento.liquidadoEm),
                clinica.fusoHorario,
              ),
            });
            if (despesa.reutilizado)
              throw new ConflitoLiquidacaoRepasse(
                "FONTE_REUTILIZADA",
                "Uma saída anterior não pode ser reaproveitada como novo repasse.",
              );
            const baixa = await liquidarDespesaNaTransacao(tx, ator, {
              chavePedido: d.chavePedido,
              despesaId: despesa.id,
              ...d.pagamento,
            });
            if (baixa.reutilizado)
              throw new ConflitoLiquidacaoRepasse(
                "FONTE_REUTILIZADA",
                "Uma baixa anterior não pode ser reaproveitada como novo repasse.",
              );
            despesaId = despesa.id;
            liquidacaoDespesaId = baixa.id;
          }
          const l = await tx.liquidacaoRepasse.create({
            data: {
              clinicaId: ator.clinicaId,
              profissionalId: d.profissionalId,
              versao: c.versaoAnterior + 1,
              anteriorId: c.anteriorId,
              assinaturaConferida: d.assinaturaConferida,
              itens: plano.itens.map((i) => ({ ...i })),
              creditosCentavos: BigInt(plano.creditosCentavos),
              ajustesNegativosCentavos: BigInt(plano.ajustesNegativosCentavos),
              valorCentavos: valor,
              referenciaConferencia: d.referenciaConferencia,
              conferenciaConfirmada: d.confirmarLiquidacao,
              compensacaoConfirmada: !!d.compensacao,
              motivoCompensacao: d.compensacao?.motivo ?? null,
              despesaId,
              liquidacaoDespesaId,
              metodo: d.pagamento?.metodo ?? null,
              liquidadoEm: d.pagamento ? new Date(d.pagamento.liquidadoEm) : null,
              autorId: ator.id,
              chavePedido: d.chavePedido,
              pedidoHash,
            },
          });
          try {
            await tx.eventoFinanceiro.create({
              data: {
                clinicaId: ator.clinicaId,
                atorId: ator.id,
                recurso: "liquidacao_repasse",
                registroId: l.id,
                acao: "criar",
                correlacaoId: d.chavePedido,
              },
            });
          } catch {
            throw new AuditoriaFinanceiraIndisponivel();
          }
          return { ...publica(l), reutilizado: false };
        },
        { timeout: 20000 },
      ),
    historico: (ator: Solicitante, entrada: unknown) =>
      banco.$transaction(
        async (tx) => {
          await autorizar(tx, ator, "financeiro", "ler");
          const d = historicoLiquidacoesRepasseSchema.parse(entrada);
          await preparar(tx, ator, "ler");
          await profissional(tx, ator, d.profissionalId);
          if (
            d.depois &&
            !(await tx.liquidacaoRepasse.findFirst({
              where: {
                clinicaId: ator.clinicaId,
                profissionalId: d.profissionalId,
                versao: d.depois,
              },
              select: { id: true },
            }))
          )
            throw new AcessoNegado();
          const linhas = await tx.liquidacaoRepasse.findMany({
            where: {
              clinicaId: ator.clinicaId,
              profissionalId: d.profissionalId,
              ...(d.depois ? { versao: { lt: d.depois } } : {}),
            },
            orderBy: { versao: "desc" },
            take: 21,
          });
          const itens = linhas.slice(0, 20).map(publica);
          return { itens, proximo: linhas.length > 20 ? itens.at(-1)!.versao : null };
        },
        { timeout: 20000 },
      ),
  };
}
