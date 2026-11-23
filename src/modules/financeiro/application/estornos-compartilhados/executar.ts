import { randomUUID } from "node:crypto";
import type { Prisma, PrismaClient } from "../../../../shared/database/generated/prisma/client";
import {
  autorizar,
  carregarSujeito,
  type Solicitante,
} from "../../../../shared/auth/policies/servidor";
import { AcessoNegado } from "../../../../shared/auth/policies/erros";
import { travarRazao } from "../recebiveis";
import { assinatura } from "../../domain/estornos-compartilhados/plano";
import {
  conferirExecucaoSchema,
  executarReversaoSchema,
  conferirItensExecucao,
  ConflitoExecucaoReversao,
} from "../../domain/estornos-compartilhados/execucao";
import { sqlStateFinanceiro } from "../../infrastructure/erros-postgres";

type Tx = Prisma.TransactionClient;
type Proposta = {
  id: string;
  pagamentoId: string;
  autorId: string;
  versao: number;
  estado: string;
  fonteExecucaoHash: string | null;
  plano: { totalCentavos: number; itens: unknown };
};
async function exigirAdmin(tx: Tx, ator: Solicitante) {
  await autorizar(tx, ator, "financeiro", "alterar");
  if (!(await carregarSujeito(tx, ator)).perfis.includes("admin")) throw new AcessoNegado();
}
async function preparar(tx: Tx, ator: Solicitante) {
  await exigirAdmin(tx, ator);
  await travarRazao(tx, ator.clinicaId);
  await exigirAdmin(tx, ator);
}
async function conferir(tx: Tx, ator: Solicitante, id: string, aprovacaoRessarcimentoId?: string) {
  const [p] = await tx.$queryRaw<
    Proposta[]
  >`SELECT id,"pagamentoId","autorId",versao,estado,"fonteExecucaoHash",plano FROM "PropostaEstornoCompartilhado" WHERE id=${id}::uuid AND "clinicaId"=${ator.clinicaId}::uuid FOR UPDATE`;
  if (!p) throw new AcessoNegado();
  if (p.versao !== 2 || p.estado !== "aprovado" || !p.fonteExecucaoHash)
    throw new ConflitoExecucaoReversao(
      "PROPOSTA",
      "Exige aprovação criada com a fonte de execução atual.",
    );
  const itens = conferirItensExecucao(p.plano.itens, p.plano.totalCentavos);
  const [fonte] = await tx.$queryRaw<
    { hash: string; aprovadorAtual: boolean; possuiPacote: boolean; escopoComercial: boolean }[]
  >`
    SELECT assinatura_execucao_reversao(${ator.clinicaId}::uuid,${p.pagamentoId}::uuid) hash,
    admin_correcao_avulsa(${p.autorId}::uuid,${ator.clinicaId}::uuid) "aprovadorAtual",
    EXISTS(SELECT 1 FROM "PropostaEstornoCompartilhado" pp CROSS JOIN LATERAL jsonb_array_elements(pp.plano->'itens') i JOIN "ItemCobranca" ic ON ic."cobrancaId"=(i->>'cobrancaId')::uuid JOIN "Pacote" pc ON pc."itemCobrancaId"=ic.id WHERE pp.id=${p.id}::uuid) "possuiPacote",
    escopo_comercial_reversao_pacote(${ator.clinicaId}::uuid,${aprovacaoRessarcimentoId ?? null}::uuid,${p.id}::uuid) "escopoComercial"`;
  if (!fonte.aprovadorAtual || fonte.hash !== p.fonteExecucaoHash)
    throw new ConflitoExecucaoReversao(
      "FONTE_OBSOLETA",
      "Fonte ou autorização mudou; prepare nova aprovação.",
    );
  return { p, itens, fonte };
}
export function criarExecucaoReversaoCompartilhada(banco: PrismaClient) {
  return {
    async conferir(ator: Solicitante, entrada: unknown) {
      const d = conferirExecucaoSchema.parse(entrada);
      return banco.$transaction(
        async (tx) => {
          await preparar(tx, ator);
          const { p, itens, fonte } = await conferir(tx, ator, d.propostaAprovadaId);
          return {
            propostaAprovadaId: p.id,
            pagamentoId: p.pagamentoId,
            fonteAtualHash: fonte.hash,
            totalCentavos: p.plano.totalCentavos,
            itens,
            aplicavel: !fonte.possuiPacote || fonte.escopoComercial,
            bloqueio: fonte.possuiPacote && !fonte.escopoComercial ? "POLITICA_COMERCIAL" : null,
            natureza: "reversao_contabil" as const,
            transferenciaBancariaComprovada: false as const,
          };
        },
        { timeout: 20000 },
      );
    },
    async aplicar(ator: Solicitante, entrada: unknown) {
      const d = executarReversaoSchema.parse(entrada),
        pedidoHash = assinatura(d);
      try {
        return await banco.$transaction(
          async (tx) => {
            await preparar(tx, ator);
            const [replay] = await tx.$queryRaw<
              { id: string; pedidoHash: string; totalCentavos: number }[]
            >`SELECT id,"pedidoHash","totalCentavos" FROM "ExecucaoReversaoCompartilhada" WHERE "clinicaId"=${ator.clinicaId}::uuid AND "autorId"=${ator.id}::uuid AND "chavePedido"=${d.chavePedido}::uuid`;
            if (replay) {
              if (replay.pedidoHash !== pedidoHash)
                throw new ConflitoExecucaoReversao(
                  "PEDIDO_DIVERGENTE",
                  "Chave já utilizada com outros dados.",
                );
              return {
                id: replay.id,
                totalCentavos: replay.totalCentavos,
                reutilizado: true,
                aplicado: true as const,
                transferenciaBancariaComprovada: false as const,
              };
            }
            const { p, itens, fonte } = await conferir(
              tx,
              ator,
              d.propostaAprovadaId,
              d.aprovacaoRessarcimentoId,
            );
            if (fonte.hash !== d.fonteAtualHash)
              throw new ConflitoExecucaoReversao(
                "FONTE_OBSOLETA",
                "Confira novamente antes de aplicar.",
              );
            if (fonte.possuiPacote && !fonte.escopoComercial)
              throw new ConflitoExecucaoReversao(
                "POLITICA_COMERCIAL",
                "A proposta de pacote não contém autorização comercial verificável para aplicação.",
              );
            const id = randomUUID();
            await tx.$executeRaw`INSERT INTO "ExecucaoReversaoCompartilhada"(id,"clinicaId","propostaId","pagamentoId","autorId","chavePedido","pedidoHash","fonteAtualHash","totalCentavos","aprovacaoRessarcimentoId") VALUES (${id}::uuid,${ator.clinicaId}::uuid,${p.id}::uuid,${p.pagamentoId}::uuid,${ator.id}::uuid,${d.chavePedido}::uuid,${pedidoHash},${fonte.hash},${p.plano.totalCentavos},${d.aprovacaoRessarcimentoId ?? null}::uuid)`;
            for (const item of itens)
              await tx.$executeRaw`INSERT INTO "ReversaoAlocacaoPagamento"("execucaoId","clinicaId","pagamentoId","alocacaoId","cobrancaId","valorCentavos") VALUES (${id}::uuid,${ator.clinicaId}::uuid,${p.pagamentoId}::uuid,${item.alocacaoId}::uuid,${item.cobrancaId}::uuid,${item.valorCentavos})`;
            await tx.$executeRaw`INSERT INTO "AuditoriaExecucaoReversao"("execucaoId","clinicaId","atorId","chavePedido") VALUES (${id}::uuid,${ator.clinicaId}::uuid,${ator.id}::uuid,${d.chavePedido}::uuid)`;
            return {
              id,
              totalCentavos: p.plano.totalCentavos,
              reutilizado: false,
              aplicado: true as const,
              transferenciaBancariaComprovada: false as const,
            };
          },
          { timeout: 20000 },
        );
      } catch (e) {
        if (["23505", "40001", "40P01", "P0001", "23514"].includes(sqlStateFinanceiro(e) ?? ""))
          throw new ConflitoExecucaoReversao(
            "CONCORRENCIA",
            "A fonte mudou ou houve concorrência. Confira o resultado antes de reenviar.",
          );
        throw e;
      }
    },
  };
}
