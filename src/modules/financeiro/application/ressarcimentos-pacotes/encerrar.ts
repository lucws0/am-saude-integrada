import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import type { Prisma, PrismaClient } from "../../../../shared/database/generated/prisma/client";
import {
  autorizar,
  carregarSujeito,
  type Solicitante,
} from "../../../../shared/auth/policies/servidor";
import { AcessoNegado } from "../../../../shared/auth/policies/erros";
import { travarRazao } from "../recebiveis";
import { carregarFontes } from "./fontes";
import {
  ConflitoRessarcimento,
  hashConteudo,
  consultaSchema,
} from "../../domain/ressarcimentos-pacotes/contratos";
import {
  simularEncerramentoRegraA,
  projetarComposicaoRegraA,
} from "../../domain/ressarcimentos-pacotes/regra-a";
import { conferirFontesRateioNaTransacao } from "../repasses/fontes-rateio";
import { criarGestaoApuracoesPacotes } from "../repasses/apuracoes-pacotes";

export const encerrarRegraASchema = consultaSchema.extend({
  chavePedido: z.uuid().transform((v) => v.toLowerCase()),
  fonteHash: z.string().regex(/^[a-f0-9]{64}$/),
  confirmarEncerramento: z.literal(true),
  confirmarReversaoContabil: z.literal(true),
});
type Tx = Prisma.TransactionClient;
async function preparar(tx: Tx, ator: Solicitante) {
  const verificar = async () => {
    await autorizar(tx, ator, "financeiro", "alterar");
    if (!(await carregarSujeito(tx, ator)).perfis.includes("admin")) throw new AcessoNegado();
  };
  await verificar();
  await travarRazao(tx, ator.clinicaId);
  await verificar();
}
async function historico(tx: Tx, ator: Solicitante, pacoteId: string) {
  const [e] = await tx.$queryRaw<
    { id: string; creditoCentavos: number; unidadesEncerradas: number; criadoEm: string }[]
  >`
    SELECT id,"creditoCentavos","unidadesEncerradas","criadoEm"::text FROM "EncerramentoPacoteRegraA" WHERE "pacoteId"=${pacoteId}::uuid AND "clinicaId"=${ator.clinicaId}::uuid`;
  return e ?? null;
}
async function simular(tx: Tx, ator: Solicitante, pacoteId: string) {
  const fonte = await carregarFontes(tx, ator, pacoteId);
  if (!fonte.venda.snapshotPrecoId)
    throw new ConflitoRessarcimento("VENDA", "A venda não possui snapshot de preço original.");
  const snapshot = await tx.snapshotPreco.findFirst({
    where: { id: fonte.venda.snapshotPrecoId, clinicaId: ator.clinicaId },
  });
  const preco = z.object({ valorCentavos: z.number().int().positive() }).parse(snapshot?.conteudo);
  const encerrada = !!(await historico(tx, ator, pacoteId));
  const eventos = fonte.movimentos.map(({ id, sequencia, tipo, sessaoId }) => ({
    id,
    sequencia,
    tipo,
    sessaoId,
  }));
  const venda = {
    clinicaId: ator.clinicaId,
    pacoteId,
    cobrancaId: fonte.venda.cobrancaId,
    cancelada: !!fonte.venda.cancelamentoId,
    encerrada,
    quantidadeItens: fonte.venda.itensCobranca,
    precoUnitarioOriginalCentavos: preco.valorCentavos,
    brutoCentavos: fonte.venda.brutoCentavos,
    descontoCentavos: fonte.venda.descontoCentavos,
    liquidoCentavos: fonte.venda.liquidoCentavos,
    alocacoes: fonte.recebimentos.map((r) => ({
      id: r.sourceId,
      pagamentoId: r.pagamentoId,
      cobrancaId: fonte.venda.cobrancaId,
      recebidoLiquidoCentavos: r.recebidoLiquidoCentavos,
    })),
  };
  const plano = simularEncerramentoRegraA(fonte.contrato, eventos, venda);
  const ultima = await tx.composicaoRateioPacote.findFirst({
    where: { clinicaId: ator.clinicaId, cobrancaId: plano.cobrancaId },
    orderBy: { versao: "desc" },
  });
  let projetada: ReturnType<typeof projetarComposicaoRegraA> | null = null;
  if (ultima) {
    const apuracaoAnterior = fonte.repasses.apuracoes.at(-1);
    if (apuracaoAnterior && apuracaoAnterior.composicaoId !== ultima.id)
      throw new ConflitoRessarcimento(
        "COMPOSICAO",
        "Atualize a apuração da composição aprovada antes de encerrar o pacote.",
      );
    const [r] = await tx.$queryRaw<
      { snapshot: Prisma.JsonValue }[]
    >`SELECT montar_composicao_rateio_pacote(${ator.clinicaId}::uuid,${plano.cobrancaId}::uuid,${ultima.politicaId}::uuid,${JSON.stringify(ultima.decisoes)}::jsonb) snapshot`;
    if (!isDeepStrictEqual(r.snapshot, ultima.snapshot))
      throw new ConflitoRessarcimento(
        "COMPOSICAO",
        "Atualize a composição de repasse antes de encerrar.",
      );
    const consumos = await tx.$queryRaw<
      { id: string }[]
    >`SELECT m.id FROM "MovimentoPacote" m WHERE m."pacoteId"=${pacoteId}::uuid AND m.tipo='consumo' AND NOT EXISTS(SELECT 1 FROM "MovimentoPacote" n WHERE n."pacoteId"=m."pacoteId" AND n."sessaoId"=m."sessaoId" AND n.sequencia>m.sequencia)`;
    projetada = projetarComposicaoRegraA(
      fonte.contrato,
      eventos,
      venda,
      ultima.snapshot,
      consumos.map((m) => m.id),
    );
  }
  const fonteHash = hashConteudo({ fonte: fonte.fonteHash, plano: plano.fonteHash });
  return { fonte, plano, ultima, projetada, fonteHash };
}
export function criarEncerramentoPacoteRegraA(banco: PrismaClient) {
  return {
    async conferir(ator: Solicitante, entrada: unknown) {
      const d = consultaSchema.parse(entrada);
      return banco.$transaction(
        async (tx) => {
          await preparar(tx, ator);
          // Verifica escopo antes de retornar até mesmo histórico.
          if (
            !(await tx.pacote.findFirst({
              where: { id: d.pacoteId, clinicaId: ator.clinicaId },
              select: { id: true },
            }))
          )
            throw new AcessoNegado();
          const encerramento = await historico(tx, ator, d.pacoteId);
          if (encerramento) return { encerramento, plano: null, fonteHash: null, bloqueio: null };
          try {
            const s = await simular(tx, ator, d.pacoteId);
            return { encerramento: null, plano: s.plano, fonteHash: s.fonteHash, bloqueio: null };
          } catch (e) {
            if (e instanceof ConflitoRessarcimento)
              return { encerramento: null, plano: null, fonteHash: null, bloqueio: e.message };
            throw e;
          }
        },
        { timeout: 30000 },
      );
    },
    async aplicar(ator: Solicitante, entrada: unknown) {
      const d = encerrarRegraASchema.parse(entrada),
        pedidoHash = hashConteudo(d);
      return banco.$transaction(
        async (tx) => {
          await preparar(tx, ator);
          const [replay] = await tx.$queryRaw<
            { id: string; pedidoHash: string; creditoCentavos: number }[]
          >`SELECT id,"pedidoHash","creditoCentavos" FROM "EncerramentoPacoteRegraA" WHERE "clinicaId"=${ator.clinicaId}::uuid AND "autorId"=${ator.id}::uuid AND "chavePedido"=${d.chavePedido}::uuid`;
          if (replay) {
            if (replay.pedidoHash !== pedidoHash)
              throw new ConflitoRessarcimento(
                "PEDIDO_DIVERGENTE",
                "Chave já utilizada com outro conteúdo.",
              );
            return {
              id: replay.id,
              valorCentavos: replay.creditoCentavos,
              reutilizado: true,
              aplicada: true,
              transferenciaBancariaComprovada: false,
            };
          }
          const s = await simular(tx, ator, d.pacoteId);
          if (s.fonteHash !== d.fonteHash)
            throw new ConflitoRessarcimento(
              "FONTE_OBSOLETA",
              "Contrato, unidades, recebimentos ou repasses mudaram. Confira novamente.",
            );
          const id = randomUUID(),
            p = s.plano;
          await tx.$executeRaw`INSERT INTO "EncerramentoPacoteRegraA"(id,"clinicaId","pacoteId","cobrancaId","autorId","chavePedido","pedidoHash","fonteHash","unidadesUtilizadas","unidadesEncerradas","precoUnitarioCentavos","creditoCentavos","sequenciaRazao",plano) VALUES (${id}::uuid,${ator.clinicaId}::uuid,${d.pacoteId}::uuid,${p.cobrancaId}::uuid,${ator.id}::uuid,${d.chavePedido}::uuid,${pedidoHash},${s.fonteHash},${p.unidadesUtilizadas},${p.unidadesAEncerrar},${p.precoUnitarioOriginalCentavos},${p.ressarcimentoCentavos},${s.fonte.movimentos.length},${JSON.stringify(p.reversoes)}::jsonb)`;
          const pagamentos = [...new Set(p.reversoes.map((r) => r.pagamentoId))];
          for (const pid of pagamentos) {
            const itens = p.reversoes.filter((r) => r.pagamentoId === pid),
              total = itens.reduce((a, r) => a + r.valorCentavos, 0),
              exec = randomUUID(),
              chave = randomUUID();
            await tx.$executeRaw`INSERT INTO "ExecucaoReversaoCompartilhada"(id,"clinicaId","encerramentoPacoteId","pagamentoId","autorId","chavePedido","pedidoHash","fonteAtualHash","totalCentavos") VALUES (${exec}::uuid,${ator.clinicaId}::uuid,${id}::uuid,${pid}::uuid,${ator.id}::uuid,${chave}::uuid,${pedidoHash},assinatura_execucao_reversao(${ator.clinicaId}::uuid,${pid}::uuid),${total})`;
            for (const i of itens)
              await tx.$executeRaw`INSERT INTO "ReversaoAlocacaoPagamento"("execucaoId","clinicaId","pagamentoId","alocacaoId","cobrancaId","valorCentavos") VALUES (${exec}::uuid,${ator.clinicaId}::uuid,${pid}::uuid,${i.alocacaoId}::uuid,${p.cobrancaId}::uuid,${i.valorCentavos})`;
            await tx.$executeRaw`INSERT INTO "AuditoriaExecucaoReversao"("execucaoId","clinicaId","atorId","chavePedido") VALUES (${exec}::uuid,${ator.clinicaId}::uuid,${ator.id}::uuid,${chave}::uuid)`;
          }
          await tx.$executeRaw`INSERT INTO "AuditoriaEncerramentoPacote"("encerramentoId","clinicaId","atorId","chavePedido") VALUES (${id}::uuid,${ator.clinicaId}::uuid,${ator.id}::uuid,${d.chavePedido}::uuid)`;
          if (s.ultima && s.projetada) {
            const fontes = await conferirFontesRateioNaTransacao(tx, ator, {
              cobrancaId: p.cobrancaId,
            });
            const [r] = await tx.$queryRaw<
              { snapshot: Prisma.JsonValue; assinatura: string }[]
            >`SELECT x AS snapshot,assinatura_composicao_rateio_pacote(x) assinatura FROM (SELECT montar_composicao_rateio_pacote(${ator.clinicaId}::uuid,${p.cobrancaId}::uuid,${s.ultima.politicaId}::uuid,${JSON.stringify(s.ultima.decisoes)}::jsonb) x) fonte`;
            if (!isDeepStrictEqual(r.snapshot, s.projetada))
              throw new ConflitoRessarcimento(
                "COMPOSICAO",
                "Projeção de repasse divergente; encerramento revertido.",
              );
            const chave = randomUUID();
            const c = await tx.composicaoRateioPacote.create({
              data: {
                clinicaId: ator.clinicaId,
                cobrancaId: p.cobrancaId,
                politicaId: s.ultima.politicaId,
                versao: s.ultima.versao + 1,
                anteriorId: s.ultima.id,
                decisoes: s.ultima.decisoes as Prisma.InputJsonValue,
                snapshot: r.snapshot as Prisma.InputJsonValue,
                fonteHash: fontes.fonteHash,
                assinatura: r.assinatura,
                referenciaValidacao: `Regra A: ${id}`,
                confirmarAprovacao: true,
                autorId: ator.id,
                chavePedido: chave,
                pedidoHash: hashConteudo({ encerramentoId: id }),
              },
            });
            await tx.eventoFinanceiro.create({
              data: {
                clinicaId: ator.clinicaId,
                atorId: ator.id,
                recurso: "composicao_rateio_pacote",
                registroId: c.id,
                acao: "criar",
                correlacaoId: chave,
              },
            });
            const transacional = new Proxy(banco, {
              get(alvo, chave) {
                if (chave === "$transaction") return async <T>(fn: (t: Tx) => Promise<T>) => fn(tx);
                return Reflect.get(alvo, chave);
              },
            });
            const apuracoes = criarGestaoApuracoesPacotes(transacional);
            const a = await apuracoes.conferir(ator, { cobrancaId: p.cobrancaId });
            if (!a.podeRegistrar)
              throw new ConflitoRessarcimento(
                "COMPOSICAO",
                "Não foi possível reconciliar o repasse; encerramento revertido.",
              );
            await apuracoes.registrar(ator, {
              cobrancaId: p.cobrancaId,
              chavePedido: randomUUID(),
              composicaoId: c.id,
              anteriorId: a.ultima?.id ?? null,
              assinaturaConferida: a.assinaturaConferencia,
              confirmarApuracao: true,
            });
          }
          return {
            id,
            valorCentavos: p.ressarcimentoCentavos,
            reutilizado: false,
            aplicada: true,
            transferenciaBancariaComprovada: false,
          };
        },
        { timeout: 30000 },
      );
    },
  };
}
export type DetalheRegraA = Awaited<
  ReturnType<ReturnType<typeof criarEncerramentoPacoteRegraA>["conferir"]>
>;
