import { createHash } from "node:crypto";
import type { Prisma, PrismaClient } from "../../../../shared/database/generated/prisma/client";
import { autorizar, type Solicitante } from "../../../../shared/auth/policies/servidor";
import { travarRazao } from "../recebiveis";
import { AuditoriaFinanceiraIndisponivel } from "../precos";
import { vinculoAvulsoSchema } from "../../domain/concluir-sessao/vinculo-avulso";
import { ConflitoFaturamentoSessao } from "../../domain/concluir-sessao/decisao";
import { prepararConclusaoFinanceiraNaTransacao } from "./preparar";

/** Vincula dívida existente sem emitir, recalcular, receber ou confirmar outbox. */
export async function vincularAvulsaNaTransacao(
  tx: Prisma.TransactionClient,
  ator: Solicitante,
  entrada: unknown,
) {
  const d = vinculoAvulsoSchema.parse(entrada);
  const pedidoHash = createHash("sha256").update(JSON.stringify(d)).digest("hex");
  await autorizar(tx, ator, "financeiro", "alterar");
  await travarRazao(tx, ator.clinicaId);
  await autorizar(tx, ator, "financeiro", "alterar");
  const anterior = await tx.origemFaturamentoSessao.findFirst({
    where: { clinicaId: ator.clinicaId, autorId: ator.id, chavePedido: d.chavePedido },
  });
  if (anterior) {
    if (anterior.tipo !== "avulsa" || anterior.pedidoHash !== pedidoHash)
      throw new ConflitoFaturamentoSessao("Chave já utilizada com outro pedido de vínculo.");
    return {
      sessaoId: anterior.sessaoId,
      eventoId: anterior.eventoId,
      versaoSessao: anterior.versaoSessao,
      cobrancaId: anterior.cobrancaId!,
      itemCobrancaId: anterior.itemCobrancaId!,
      reutilizado: true,
    };
  }
  const p = await prepararConclusaoFinanceiraNaTransacao(tx, ator, d.eventoId);
  if (
    p.tipo !== "verificar_outras_coberturas" ||
    p.origemFaturamento ||
    p.mensalidadePrevista ||
    p.competenciaRegistrada
  )
    throw new ConflitoFaturamentoSessao(
      "Sessão indisponível para vínculo avulso. Solicite conciliação.",
    );
  const sessao = await tx.sessao.findUniqueOrThrow({
    where: { id: p.sessaoId },
    select: { id: true, versao: true, pacienteId: true, servicoId: true, profissionalId: true },
  });
  if (sessao.versao !== d.versaoSessao)
    throw new ConflitoFaturamentoSessao("Versão da sessão alterada. Atualize a conferência.");
  // Consulta direta: o item selecionado pode estar além da primeira página da conferência.
  const linhas = await tx.$queryRaw<{ cobrancaId: string }[]>`
    SELECT c.id AS "cobrancaId" FROM "ItemCobranca" i
    JOIN "Cobranca" c ON c.id=i."cobrancaId"
    JOIN "SnapshotPreco" s ON s.id=i."snapshotPrecoId"
    WHERE i.id=${d.itemCobrancaId}::uuid AND c."clinicaId"=${ator.clinicaId}::uuid
    AND s."clinicaId"=${ator.clinicaId}::uuid AND c."pacienteId"=${sessao.pacienteId}::uuid
    AND s."servicoId"=${sessao.servicoId}::uuid AND s."profissionalId"=${sessao.profissionalId}::uuid
    AND i.quantidade=1 AND i."competenciaMensalidadeId" IS NULL
    AND (SELECT count(*) FROM "ItemCobranca" WHERE "cobrancaId"=c.id)=1
    AND NOT EXISTS(SELECT 1 FROM "Pacote" WHERE "itemCobrancaId"=i.id)
    AND NOT EXISTS(SELECT 1 FROM "CancelamentoCobranca" WHERE "cobrancaId"=c.id)
    AND NOT EXISTS(SELECT 1 FROM "OrigemFaturamentoSessao" WHERE "itemCobrancaId"=i.id)`;
  const item = linhas.at(0);
  if (!item)
    throw new ConflitoFaturamentoSessao(
      "Cobrança individual indisponível ou divergente. Solicite conciliação.",
    );
  await tx.origemFaturamentoSessao.create({
    data: {
      sessaoId: sessao.id,
      clinicaId: ator.clinicaId,
      tipo: "avulsa",
      eventoId: d.eventoId,
      versaoSessao: d.versaoSessao,
      cobrancaId: item.cobrancaId,
      itemCobrancaId: d.itemCobrancaId,
      autorId: ator.id,
      chavePedido: d.chavePedido,
      pedidoHash,
      motivoVinculo: d.motivo,
      confirmacaoVinculo: d.confirmarVinculo,
    },
  });
  try {
    await tx.eventoFinanceiro.create({
      data: {
        clinicaId: ator.clinicaId,
        atorId: ator.id,
        recurso: "origem_sessao",
        registroId: sessao.id,
        acao: "aplicar",
        correlacaoId: d.chavePedido,
      },
    });
  } catch {
    throw new AuditoriaFinanceiraIndisponivel();
  }
  return {
    sessaoId: sessao.id,
    eventoId: d.eventoId,
    versaoSessao: d.versaoSessao,
    cobrancaId: item.cobrancaId,
    itemCobrancaId: d.itemCobrancaId,
    reutilizado: false,
  };
}
export function criarVinculoAvulsaSessao(banco: PrismaClient) {
  return (ator: Solicitante, entrada: unknown) =>
    banco.$transaction((tx) => vincularAvulsaNaTransacao(tx, ator, entrada), { timeout: 20000 });
}
