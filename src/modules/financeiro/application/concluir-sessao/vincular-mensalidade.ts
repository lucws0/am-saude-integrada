import { z } from "zod";
import type { Solicitante } from "../../../../shared/auth/policies/servidor";
import type { Prisma, PrismaClient } from "../../../../shared/database/generated/prisma/client";
import { prepararConclusaoFinanceiraNaTransacao } from "./preparar";
import { emitirMensalidadeNaTransacao } from "../mensalidades/emitir";
import { AuditoriaFinanceiraIndisponivel } from "../precos";
import { ConflitoFaturamentoSessao } from "../../domain/concluir-sessao/decisao";
/** Comando interno transacional. Não confirma outbox nem tenta modalidade avulsa.
 * Nova origem e eventual emissão mensal são revertidas juntas em caso de falha.
 */
export async function vincularMensalidadeNaTransacao(
  tx: Prisma.TransactionClient,
  ator: Solicitante,
  entrada: unknown,
) {
  const { eventoId } = z.strictObject({ eventoId: z.uuid() }).parse(entrada);
  const d = await prepararConclusaoFinanceiraNaTransacao(tx, ator, eventoId);
  if (
    d.tipo === "coberto_por_mensalidade" &&
    d.origemFaturamento?.competenciaMensalidadeId &&
    d.origemFaturamento.cobrancaId
  )
    return {
      sessaoId: d.sessaoId,
      eventoId,
      competenciaId: d.origemFaturamento.competenciaMensalidadeId,
      cobrancaId: d.origemFaturamento.cobrancaId,
      reutilizado: true,
    };
  if (d.tipo !== "verificar_outras_coberturas" || !d.mensalidadePrevista || d.origemFaturamento)
    throw new ConflitoFaturamentoSessao(
      "Conclusão sem mensalidade elegível ou com outra origem. Solicite conciliação.",
    );
  const cobranca = await emitirMensalidadeNaTransacao(tx, ator, {
    contratoId: d.mensalidadePrevista.contratoId,
    competencia: d.mensalidadePrevista.competencia,
  });
  if (await tx.cancelamentoCobranca.findUnique({ where: { cobrancaId: cobranca.id } }))
    throw new ConflitoFaturamentoSessao("Cobrança da competência cancelada. Solicite conciliação.");
  const evento = await tx.outboxSessao.findFirstOrThrow({
    where: { id: eventoId, clinicaId: ator.clinicaId },
    select: { versaoSessao: true },
  });
  await tx.origemFaturamentoSessao.create({
    data: {
      sessaoId: d.sessaoId,
      clinicaId: ator.clinicaId,
      tipo: "mensalidade",
      eventoId,
      versaoSessao: evento.versaoSessao,
      competenciaMensalidadeId: cobranca.competenciaId,
      cobrancaId: cobranca.id,
      autorId: ator.id,
    },
  });
  try {
    await tx.eventoFinanceiro.create({
      data: {
        clinicaId: ator.clinicaId,
        atorId: ator.id,
        recurso: "origem_sessao",
        registroId: d.sessaoId,
        acao: "aplicar",
        correlacaoId: eventoId,
      },
    });
  } catch {
    throw new AuditoriaFinanceiraIndisponivel();
  }
  return {
    sessaoId: d.sessaoId,
    eventoId,
    competenciaId: cobranca.competenciaId,
    cobrancaId: cobranca.id,
    reutilizado: false,
  };
}
export function criarVinculoMensalidadeSessao(banco: PrismaClient) {
  return (ator: Solicitante, entrada: unknown) =>
    banco.$transaction((tx) => vincularMensalidadeNaTransacao(tx, ator, entrada), {
      timeout: 20000,
    });
}
