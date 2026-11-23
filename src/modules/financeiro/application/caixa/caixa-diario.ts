import { createHash } from "node:crypto";
import type {
  AjusteFechamentoCaixa,
  CaixaDiario,
  FechamentoCaixa,
  Prisma,
  PrismaClient,
} from "../../../../shared/database/generated/prisma/client";
import { autorizar, type Solicitante } from "../../../../shared/auth/policies/servidor";
import { AcessoNegado } from "../../../../shared/auth/policies/erros";
import {
  abrirCaixaSchema,
  consultarCaixaSchema,
  consultarCaixaDiaSchema,
  fecharCaixaSchema,
  ajustarFechamentoSchema,
  historicoAjustesCaixaSchema,
  ConflitoCaixa,
} from "../../domain/caixa-diario";
import { dataFinanceiraNoFuso } from "../../domain/cobrancas";
import { AuditoriaFinanceiraIndisponivel } from "../precos";
import { travarRazao } from "../recebiveis";

type Tx = Prisma.TransactionClient;
type Movimentos = {
  recebido: bigint;
  despesas: bigint;
  assinatura: string;
  estornos: { estornoId: string; valorCentavos: number; motivo: string }[];
};
const hash = (pedido: unknown) => createHash("sha256").update(JSON.stringify(pedido)).digest("hex");
function numeroExato(valor: bigint) {
  const numero = Number(valor);
  if (!Number.isSafeInteger(numero)) throw new Error("Valor de caixa fora do intervalo suportado.");
  return numero;
}
async function autorizarCaixa(tx: Tx, ator: Solicitante, acao: "ler" | "criar" | "alterar") {
  await autorizar(tx, ator, "financeiro", acao);
  await travarRazao(tx, ator.clinicaId);
  await autorizar(tx, ator, "financeiro", acao);
}
async function auditar(
  tx: Tx,
  ator: Solicitante,
  recurso: "caixa_diario" | "fechamento_caixa" | "ajuste_fechamento",
  registroId: string,
  chavePedido: string,
) {
  try {
    await tx.eventoFinanceiro.create({
      data: {
        clinicaId: ator.clinicaId,
        atorId: ator.id,
        recurso,
        registroId,
        acao: "criar",
        correlacaoId: chavePedido,
      },
    });
  } catch {
    throw new AuditoriaFinanceiraIndisponivel();
  }
}
async function obterCaixa(tx: Tx, ator: Solicitante, caixaId: string) {
  const caixa = await tx.caixaDiario.findUnique({
    where: { id_clinicaId: { id: caixaId, clinicaId: ator.clinicaId } },
    include: {
      fechamento: {
        include: {
          ajustes: { orderBy: { versao: "desc" }, take: 1 },
          _count: { select: { ajustes: true } },
        },
      },
    },
  });
  if (!caixa) throw new AcessoNegado();
  return caixa;
}
async function movimentos(tx: Tx, caixa: CaixaDiario) {
  const [movimento] = await tx.$queryRaw<
    Movimentos[]
  >`SELECT * FROM movimentos_caixa_diario(${caixa.clinicaId}::uuid,${caixa.data.toISOString().slice(0, 10)}::date,${caixa.fusoHorario}::text)`;
  return movimento;
}
function fechamentoPublico(fechamento: FechamentoCaixa | AjusteFechamentoCaixa) {
  return {
    id: fechamento.id,
    recebidoCentavos: numeroExato(fechamento.recebidoCentavos),
    despesasCentavos: numeroExato(fechamento.despesasCentavos),
    devolvidoCentavos: numeroExato(fechamento.devolvidoCentavos),
    esperadoCentavos: numeroExato(fechamento.esperadoCentavos),
    contadoCentavos: fechamento.contadoCentavos,
    diferencaCentavos: numeroExato(fechamento.diferencaCentavos),
    motivoDiferenca: fechamento.motivoDiferenca,
    estornosConferidos: fechamento.estornosConferidos,
    criadoEm: fechamento.criadoEm.toISOString(),
  };
}

function ajustePublico(ajuste: AjusteFechamentoCaixa) {
  return {
    ...fechamentoPublico(ajuste),
    versao: ajuste.versao,
    anteriorId: ajuste.anteriorId,
    motivoAjuste: ajuste.motivoAjuste,
  };
}
function conferirTotais(
  caixa: CaixaDiario,
  movimento: Movimentos,
  pedido: {
    assinaturaConferida: string;
    estornosConferidos: { estornoId: string; saiuDoCaixa: boolean }[];
    contadoCentavos: number;
    motivoDiferenca: string | null;
  },
) {
  if (movimento.assinatura !== pedido.assinaturaConferida)
    throw new ConflitoCaixa("CONFERENCIA", "Os movimentos mudaram. Confira o caixa novamente.");
  const decisoes = new Map(
    pedido.estornosConferidos.map((item) => [item.estornoId, item.saiuDoCaixa]),
  );
  if (
    decisoes.size !== movimento.estornos.length ||
    movimento.estornos.some((item) => !decisoes.has(item.estornoId))
  )
    throw new ConflitoCaixa(
      "CONFERENCIA",
      "Confira a movimentação física de todos os estornos em dinheiro.",
    );
  const devolvido = movimento.estornos.reduce(
    (total, item) => total + (decisoes.get(item.estornoId) ? BigInt(item.valorCentavos) : 0n),
    0n,
  );
  const esperado =
    BigInt(caixa.saldoInicialCentavos) + movimento.recebido - movimento.despesas - devolvido;
  const diferenca = BigInt(pedido.contadoCentavos) - esperado;
  numeroExato(esperado);
  numeroExato(diferenca);
  if (diferenca !== 0n && !pedido.motivoDiferenca)
    throw new ConflitoCaixa(
      "DIFERENCA",
      "Justifique a diferença entre o saldo esperado e o contado.",
    );
  return { devolvido, esperado, diferenca };
}

export function criarGestaoCaixaDiario(banco: PrismaClient) {
  return {
    abrir: (ator: Solicitante, entrada: unknown) =>
      banco.$transaction(
        async (tx) => {
          await autorizarCaixa(tx, ator, "criar");
          const pedido = abrirCaixaSchema.parse(entrada),
            pedidoHash = hash(pedido);
          const anterior = await tx.caixaDiario.findUnique({
            where: {
              clinicaId_autorId_chavePedido: {
                clinicaId: ator.clinicaId,
                autorId: ator.id,
                chavePedido: pedido.chavePedido,
              },
            },
          });
          if (anterior) {
            if (anterior.pedidoHash !== pedidoHash)
              throw new ConflitoCaixa(
                "PEDIDO_DIVERGENTE",
                "A solicitação já foi usada com outros dados.",
              );
            return { id: anterior.id, reutilizado: true };
          }
          const { fusoHorario } = await tx.clinica.findUniqueOrThrow({
            where: { id: ator.clinicaId },
            select: { fusoHorario: true },
          });
          if (pedido.data > dataFinanceiraNoFuso(new Date(), fusoHorario))
            throw new ConflitoCaixa("DATA", "A data do caixa não pode estar no futuro.");
          if (
            await tx.caixaDiario.findUnique({
              where: { clinicaId_data: { clinicaId: ator.clinicaId, data: new Date(pedido.data) } },
            })
          )
            throw new ConflitoCaixa("JA_ABERTO", "Já existe caixa registrado para este dia.");
          const caixa = await tx.caixaDiario.create({
            data: {
              ...pedido,
              data: new Date(pedido.data),
              clinicaId: ator.clinicaId,
              autorId: ator.id,
              fusoHorario,
              pedidoHash,
            },
          });
          await auditar(tx, ator, "caixa_diario", caixa.id, pedido.chavePedido);
          return { id: caixa.id, reutilizado: false };
        },
        { timeout: 20000 },
      ),

    conferir: (ator: Solicitante, entrada: unknown) =>
      banco.$transaction(
        async (tx) => {
          await autorizarCaixa(tx, ator, "ler");
          const { caixaId } = consultarCaixaSchema.parse(entrada);
          const caixa = await obterCaixa(tx, ator, caixaId),
            movimento = await movimentos(tx, caixa);
          return {
            caixaId: caixa.id,
            data: caixa.data.toISOString().slice(0, 10),
            fusoHorario: caixa.fusoHorario,
            saldoInicialCentavos: caixa.saldoInicialCentavos,
            recebidoDinheiroCentavos: numeroExato(movimento.recebido),
            despesasDinheiroCentavos: numeroExato(movimento.despesas),
            esperadoAntesDevolucoesCentavos: numeroExato(
              BigInt(caixa.saldoInicialCentavos) + movimento.recebido - movimento.despesas,
            ),
            estornosDinheiro: movimento.estornos,
            assinaturaConferencia: movimento.assinatura,
            fechamento: caixa.fechamento && fechamentoPublico(caixa.fechamento),
            ultimoAjusteId: caixa.fechamento?.ajustes[0]?.id ?? null,
            totalAjustes: caixa.fechamento?._count.ajustes ?? 0,
            ajusteAtual: caixa.fechamento?.ajustes[0]
              ? ajustePublico(caixa.fechamento.ajustes[0])
              : null,
            movimentosPosterioresAoFechamento:
              !!caixa.fechamento &&
              (caixa.fechamento.ajustes[0]?.assinaturaConferida ??
                caixa.fechamento.assinaturaConferida) !== movimento.assinatura,
          };
        },
        { timeout: 20000 },
      ),

    fechar: (ator: Solicitante, entrada: unknown) =>
      banco.$transaction(
        async (tx) => {
          await autorizarCaixa(tx, ator, "alterar");
          const pedido = fecharCaixaSchema.parse(entrada),
            pedidoHash = hash(pedido);
          const anterior = await tx.fechamentoCaixa.findUnique({
            where: {
              clinicaId_autorId_chavePedido: {
                clinicaId: ator.clinicaId,
                autorId: ator.id,
                chavePedido: pedido.chavePedido,
              },
            },
          });
          if (anterior) {
            if (anterior.pedidoHash !== pedidoHash)
              throw new ConflitoCaixa(
                "PEDIDO_DIVERGENTE",
                "A solicitação já foi usada com outros dados.",
              );
            return { ...fechamentoPublico(anterior), reutilizado: true };
          }
          const caixa = await obterCaixa(tx, ator, pedido.caixaId);
          if (caixa.fechamento)
            throw new ConflitoCaixa("JA_FECHADO", "O caixa já possui fechamento.");
          const movimento = await movimentos(tx, caixa);
          const totais = conferirTotais(caixa, movimento, pedido);
          const fechamento = await tx.fechamentoCaixa.create({
            data: {
              caixaId: caixa.id,
              clinicaId: ator.clinicaId,
              autorId: ator.id,
              chavePedido: pedido.chavePedido,
              pedidoHash,
              assinaturaConferida: pedido.assinaturaConferida,
              recebidoCentavos: movimento.recebido,
              despesasCentavos: movimento.despesas,
              devolvidoCentavos: totais.devolvido,
              esperadoCentavos: totais.esperado,
              contadoCentavos: pedido.contadoCentavos,
              diferencaCentavos: totais.diferenca,
              motivoDiferenca: pedido.motivoDiferenca,
              estornosConferidos: pedido.estornosConferidos,
            },
          });
          await auditar(tx, ator, "fechamento_caixa", fechamento.id, pedido.chavePedido);
          return { ...fechamentoPublico(fechamento), reutilizado: false };
        },
        { timeout: 20000 },
      ),

    ajustar: (ator: Solicitante, entrada: unknown) =>
      banco.$transaction(
        async (tx) => {
          await autorizarCaixa(tx, ator, "alterar");
          const pedido = ajustarFechamentoSchema.parse(entrada),
            pedidoHash = hash(pedido);
          const anterior = await tx.ajusteFechamentoCaixa.findUnique({
            where: {
              clinicaId_autorId_chavePedido: {
                clinicaId: ator.clinicaId,
                autorId: ator.id,
                chavePedido: pedido.chavePedido,
              },
            },
          });
          if (anterior) {
            if (anterior.pedidoHash !== pedidoHash)
              throw new ConflitoCaixa(
                "PEDIDO_DIVERGENTE",
                "A solicitação já foi usada com outros dados.",
              );
            return { ...ajustePublico(anterior), reutilizado: true };
          }
          const caixa = await obterCaixa(tx, ator, pedido.caixaId);
          if (!caixa.fechamento)
            throw new ConflitoCaixa("CONFERENCIA", "Feche o caixa antes de registrar um ajuste.");
          const ultimo = caixa.fechamento.ajustes[0];
          if (pedido.ultimoAjusteId !== (ultimo?.id ?? null))
            throw new ConflitoCaixa(
              "CONFERENCIA",
              "A revisão anterior mudou. Confira o caixa novamente.",
            );
          const movimento = await movimentos(tx, caixa);
          const totais = conferirTotais(caixa, movimento, pedido);
          const ajuste = await tx.ajusteFechamentoCaixa.create({
            data: {
              caixaId: caixa.id,
              clinicaId: ator.clinicaId,
              fechamentoId: caixa.fechamento.id,
              autorId: ator.id,
              versao: (ultimo?.versao ?? 0) + 1,
              anteriorId: ultimo?.id ?? null,
              motivoAjuste: pedido.motivoAjuste,
              chavePedido: pedido.chavePedido,
              pedidoHash,
              assinaturaConferida: pedido.assinaturaConferida,
              recebidoCentavos: movimento.recebido,
              despesasCentavos: movimento.despesas,
              devolvidoCentavos: totais.devolvido,
              esperadoCentavos: totais.esperado,
              contadoCentavos: pedido.contadoCentavos,
              diferencaCentavos: totais.diferenca,
              motivoDiferenca: pedido.motivoDiferenca,
              estornosConferidos: pedido.estornosConferidos,
            },
          });
          await auditar(tx, ator, "ajuste_fechamento", ajuste.id, pedido.chavePedido);
          return { ...ajustePublico(ajuste), reutilizado: false };
        },
        { timeout: 20000 },
      ),

    historicoAjustes: (ator: Solicitante, entrada: unknown) =>
      banco.$transaction(
        async (tx) => {
          await autorizarCaixa(tx, ator, "ler");
          const pedido = historicoAjustesCaixaSchema.parse(entrada);
          const caixa = await obterCaixa(tx, ator, pedido.caixaId);
          if (!caixa.fechamento) {
            if (pedido.depois) throw new AcessoNegado();
            return { itens: [], proximo: null };
          }
          const escopo = { fechamentoId: caixa.fechamento.id, clinicaId: ator.clinicaId };
          if (
            pedido.depois &&
            !(await tx.ajusteFechamentoCaixa.findFirst({
              where: { ...escopo, versao: pedido.depois },
              select: { id: true },
            }))
          )
            throw new AcessoNegado();
          const linhas = await tx.ajusteFechamentoCaixa.findMany({
            where: { ...escopo, ...(pedido.depois ? { versao: { lt: pedido.depois } } : {}) },
            orderBy: { versao: "desc" },
            take: 21,
          });
          const pagina = linhas.slice(0, 20);
          return {
            itens: pagina.map(ajustePublico),
            proximo: linhas.length > 20 ? pagina.at(-1)!.versao : null,
          };
        },
        { timeout: 20000 },
      ),

    consultarDia: (ator: Solicitante, entrada: unknown) =>
      banco.$transaction(async (tx) => {
        await autorizarCaixa(tx, ator, "ler");
        const pedido = consultarCaixaDiaSchema.parse(entrada);
        const clinica = await tx.clinica.findUniqueOrThrow({
          where: { id: ator.clinicaId },
          select: { fusoHorario: true },
        });
        const data = pedido.data ?? dataFinanceiraNoFuso(new Date(), clinica.fusoHorario);
        const caixa = await tx.caixaDiario.findUnique({
          where: { clinicaId_data: { clinicaId: ator.clinicaId, data: new Date(data) } },
          select: { id: true, fusoHorario: true },
        });
        return {
          data,
          fusoHorario: caixa?.fusoHorario ?? clinica.fusoHorario,
          caixaId: caixa?.id ?? null,
        };
      }),
  };
}
