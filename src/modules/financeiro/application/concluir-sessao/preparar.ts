import { consultarMensalidadeSessaoNaTransacao } from "../mensalidades/contratos";
import { z } from "zod";
import type { Prisma, PrismaClient } from "../../../../shared/database/generated/prisma/client";
import { autorizar, type Solicitante } from "../../../../shared/auth/policies/servidor";
import { AcessoNegado } from "../../../../shared/auth/policies/erros";
import { travarRazao } from "../recebiveis";
import {
  avaliarConclusaoFinanceira,
  ConflitoFaturamentoSessao,
} from "../../domain/concluir-sessao/decisao";

/** Futuro consumidor deve decidir e persistir o efeito na MESMA transação.
 * Esta função não confirma evento, não gera cobrança e não consome outra unidade.
 */
export async function prepararConclusaoFinanceiraNaTransacao(
  tx: Prisma.TransactionClient,
  ator: Solicitante,
  eventoId: string,
) {
  await autorizar(tx, ator, "financeiro", "alterar");
  await travarRazao(tx, ator.clinicaId);
  await autorizar(tx, ator, "financeiro", "alterar");
  const evento = await tx.outboxSessao.findFirst({
    where: { id: eventoId, clinicaId: ator.clinicaId },
    select: {
      id: true,
      clinicaId: true,
      sessaoId: true,
      tipo: true,
      versaoSessao: true,
      chaveNegocio: true,
    },
  });
  if (!evento) throw new AcessoNegado();
  await tx.$queryRaw`SELECT id FROM "Sessao" WHERE id=${evento.sessaoId}::uuid AND "clinicaId"=${ator.clinicaId}::uuid FOR SHARE`;
  const sessao = await tx.sessao.findFirst({
    where: { id: evento.sessaoId, clinicaId: ator.clinicaId },
    select: { id: true, clinicaId: true, status: true, versao: true },
  });
  if (!sessao) throw new AcessoNegado();
  const coberturas = await tx.$queryRaw<{ pacoteId: string; movimentoId: string; tipo: string }[]>`
    SELECT m."pacoteId",m.id AS "movimentoId",m.tipo FROM (
      SELECT DISTINCT ON ("pacoteId") id,"pacoteId",tipo FROM "MovimentoPacote"
      WHERE "sessaoId"=${sessao.id}::uuid AND "clinicaId"=${ator.clinicaId}::uuid
      ORDER BY "pacoteId",sequencia DESC
    ) m WHERE m.tipo IN ('reserva','consumo')`;
  // O payload da outbox e snapshots clínicos não são fontes de autorização ou de cobertura.
  const decisao = avaliarConclusaoFinanceira({ evento, sessao, coberturas });
  const origem = await tx.origemFaturamentoSessao.findFirst({
    where: { sessaoId: sessao.id, clinicaId: ator.clinicaId },
    select: {
      tipo: true,
      eventoId: true,
      pacoteId: true,
      consumoId: true,
      versaoSessao: true,
      competenciaMensalidadeId: true,
      cobrancaId: true,
      itemCobrancaId: true,
    },
  });
  if (
    decisao.tipo === "coberto_por_pacote" &&
    (!origem ||
      origem.tipo !== "pacote" ||
      origem.eventoId !== evento.id ||
      origem.pacoteId !== decisao.pacoteId ||
      origem.consumoId !== decisao.consumoId ||
      origem.versaoSessao !== evento.versaoSessao)
  )
    throw new ConflitoFaturamentoSessao(
      "Consumo sem origem financeira correspondente. Solicite conciliação.",
    );
  if (
    decisao.tipo === "verificar_outras_coberturas" &&
    origem &&
    (!["mensalidade", "avulsa"].includes(origem.tipo) ||
      origem.eventoId !== evento.id ||
      origem.versaoSessao !== evento.versaoSessao ||
      (origem.tipo === "mensalidade" && !origem.competenciaMensalidadeId) ||
      (origem.tipo === "avulsa" && !origem.itemCobrancaId) ||
      !origem.cobrancaId)
  )
    throw new ConflitoFaturamentoSessao(
      "Sessão já possui origem financeira. Solicite conciliação antes de faturar.",
    );
  if (decisao.tipo === "compensacao_necessaria" && origem?.tipo === "mensalidade") {
    const compensacao = await tx.compensacaoOrigemMensal.findFirst({
      where: { eventoId: evento.id, clinicaId: ator.clinicaId, sessaoId: sessao.id },
      select: { id: true, efeito: true, versaoSessao: true },
    });
    if (compensacao)
      return {
        ...decisao,
        tipo: "compensacao_mensal_registrada" as const,
        origemFaturamento: origem,
        compensacaoMensal: compensacao,
        mensalidadePrevista: null,
        competenciaRegistrada: null,
      };
  }
  if (decisao.tipo === "compensacao_necessaria" && origem?.tipo === "avulsa") {
    const compensacao = await tx.compensacaoOrigemAvulsa.findFirst({
      where: { eventoId: evento.id, clinicaId: ator.clinicaId, sessaoId: sessao.id },
      select: { id: true, efeito: true, versaoSessao: true },
    });
    if (compensacao)
      return {
        ...decisao,
        tipo: "compensacao_avulsa_registrada" as const,
        origemFaturamento: origem,
        compensacaoAvulsa: compensacao,
        mensalidadePrevista: null,
        competenciaRegistrada: null,
      };
  }
  const mensalidadePrevista = await consultarMensalidadeSessaoNaTransacao(tx, ator, sessao.id);
  if (decisao.tipo === "coberto_por_pacote" && mensalidadePrevista)
    throw new ConflitoFaturamentoSessao(
      "Sessão com pacote e mensalidade no mesmo escopo. Solicite conciliação.",
    );
  if (decisao.tipo === "verificar_outras_coberturas" && origem?.tipo === "avulsa") {
    if (mensalidadePrevista)
      throw new ConflitoFaturamentoSessao(
        "Sessão com origem avulsa e mensalidade. Solicite conciliação.",
      );
    return {
      ...decisao,
      tipo: "coberto_por_avulsa" as const,
      origemFaturamento: origem,
      mensalidadePrevista: null,
      competenciaRegistrada: null,
    };
  }
  const registrada = mensalidadePrevista
    ? await tx.competenciaMensalidade.findFirst({
        where: {
          clinicaId: ator.clinicaId,
          contratoId: mensalidadePrevista.contratoId,
          competencia: mensalidadePrevista.competencia,
        },
        select: {
          id: true,
          contratoId: true,
          competencia: true,
          iniciaEm: true,
          terminaEm: true,
          vencimento: true,
          valorCentavos: true,
        },
      })
    : null;
  const competenciaRegistrada = registrada
    ? {
        ...registrada,
        iniciaEm: registrada.iniciaEm.toISOString().slice(0, 10),
        terminaEm: registrada.terminaEm.toISOString().slice(0, 10),
        vencimento: registrada.vencimento.toISOString().slice(0, 10),
      }
    : null;
  if (decisao.tipo === "verificar_outras_coberturas" && origem?.tipo === "mensalidade")
    return {
      ...decisao,
      tipo: "coberto_por_mensalidade" as const,
      origemFaturamento: origem,
      mensalidadePrevista,
      competenciaRegistrada,
    };
  return { ...decisao, origemFaturamento: origem, mensalidadePrevista, competenciaRegistrada };
}
export function criarPreparacaoConclusaoFinanceira(banco: PrismaClient) {
  return async (ator: Solicitante, entrada: unknown) => {
    const d = z.strictObject({ eventoId: z.uuid() }).parse(entrada);
    return banco.$transaction((tx) => prepararConclusaoFinanceiraNaTransacao(tx, ator, d.eventoId));
  };
}
