import { createHash } from "node:crypto";
import type { Prisma, PrismaClient } from "../../../../shared/database/generated/prisma/client";
import { autorizar, type Solicitante } from "../../../../shared/auth/policies/servidor";
import { criarCobrancaNaTransacao, contextoPaciente, contextoServico } from "../cobrancas";
import { simularPrecoNaTransacao, AuditoriaFinanceiraIndisponivel } from "../precos";
import { dataFinanceiraNoFuso } from "../../domain/cobrancas";
import { ConflitoFaturamentoSessao } from "../../domain/concluir-sessao/decisao";
import {
  conferenciaEmissaoAvulsaSchema,
  emitirAvulsaSchema,
} from "../../domain/concluir-sessao/emissao-avulsa";
import { conferirAvulsaNaTransacao } from "./conferir-avulsa";
import { travarRazao } from "../recebiveis";

/** Conferência somente de leitura. Não autoriza emissão automática ou reutilização posterior sem revalidação. */
export async function conferirEmissaoAvulsaNaTransacao(
  tx: Prisma.TransactionClient,
  ator: Solicitante,
  entrada: unknown,
) {
  const d = conferenciaEmissaoAvulsaSchema.parse(entrada);
  await autorizar(tx, ator, "financeiro", "criar");
  const c = await conferirAvulsaNaTransacao(tx, ator, { eventoId: d.eventoId });
  if (c.candidatas.existemNoContexto)
    throw new ConflitoFaturamentoSessao(
      "Há cobranças manuais sem vínculo no contexto. Concilie antes de emitir.",
    );
  const s = c.sessao;
  await contextoPaciente(
    tx,
    ator,
    s.pacienteId,
    d.pagador.tipo === "responsavel" ? d.pagador.responsavelId : null,
  );
  await contextoServico(tx, ator, s.servicoId, s.profissionalId);
  const preco = await simularPrecoNaTransacao(tx, ator, {
    servicoId: s.servicoId,
    profissionalId: s.profissionalId,
    instante: s.inicio,
  });
  const clinica = await tx.clinica.findUniqueOrThrow({
    where: { id: ator.clinicaId },
    select: { fusoHorario: true },
  });
  return {
    tipo: "emissao_avulsa_conferida" as const,
    eventoId: d.eventoId,
    sessao: s,
    preco,
    pagador: d.pagador,
    vencimento: d.vencimento,
    dataSessao: dataFinanceiraNoFuso(new Date(s.inicio), clinica.fusoHorario),
    fusoHorario: clinica.fusoHorario,
    emissaoAutomaticaAutorizada: false as const,
  };
}
/** Nova dívida, snapshot, origem e auditorias atômicos; não recebe dinheiro nem confirma outbox. */
export async function emitirAvulsaNaTransacao(
  tx: Prisma.TransactionClient,
  ator: Solicitante,
  entrada: unknown,
) {
  const d = emitirAvulsaSchema.parse(entrada);
  const pedidoHash = createHash("sha256").update(JSON.stringify(d)).digest("hex");
  await autorizar(tx, ator, "financeiro", "criar");
  await autorizar(tx, ator, "financeiro", "alterar");
  await travarRazao(tx, ator.clinicaId);
  await autorizar(tx, ator, "financeiro", "criar");
  await autorizar(tx, ator, "financeiro", "alterar");
  const anterior = await tx.origemFaturamentoSessao.findFirst({
    where: { clinicaId: ator.clinicaId, autorId: ator.id, chavePedido: d.chavePedido },
  });
  if (anterior) {
    if (
      anterior.tipo !== "avulsa" ||
      anterior.motivoVinculo !== "emissao_avulsa_conferida" ||
      anterior.pedidoHash !== pedidoHash
    )
      throw new ConflitoFaturamentoSessao("Chave já utilizada com outro pedido financeiro.");
    return {
      sessaoId: anterior.sessaoId,
      eventoId: anterior.eventoId,
      versaoSessao: anterior.versaoSessao,
      cobrancaId: anterior.cobrancaId!,
      itemCobrancaId: anterior.itemCobrancaId!,
      reutilizado: true,
    };
  }
  const c = await conferirEmissaoAvulsaNaTransacao(tx, ator, {
    eventoId: d.eventoId,
    pagador: d.pagador,
    vencimento: d.vencimento,
  });
  if (c.sessao.versao !== d.versaoSessao)
    throw new ConflitoFaturamentoSessao("Versão da sessão alterada. Confira novamente.");
  if (
    c.preco.regraPrecoId !== d.regraConferidaId ||
    c.preco.valorCentavos !== d.valorConferidoCentavos
  )
    throw new ConflitoFaturamentoSessao(
      "Preço alterado ou divergente da conferência. Confira novamente.",
    );
  if (
    await tx.cobranca.findFirst({
      where: { clinicaId: ator.clinicaId, autorId: ator.id, chavePedido: d.chavePedido },
      select: { id: true },
    })
  )
    throw new ConflitoFaturamentoSessao(
      "Chave já utilizada por cobrança existente. Solicite conciliação.",
    );
  const cobranca = await criarCobrancaNaTransacao(
    tx,
    ator,
    {
      chavePedido: d.chavePedido,
      pacienteId: c.sessao.pacienteId,
      pagador:
        d.pagador.tipo === "paciente"
          ? { tipo: "paciente", pacienteId: c.sessao.pacienteId }
          : d.pagador,
      vencimento: d.vencimento,
      desconto: null,
      itens: [
        {
          servicoId: c.sessao.servicoId,
          profissionalId: c.sessao.profissionalId,
          instante: c.sessao.inicio,
          regraConferidaId: c.preco.regraPrecoId,
        },
      ],
    },
    { aguardarOrigemSessao: true },
  );
  const item = await tx.itemCobranca.findFirstOrThrow({
    where: { cobrancaId: cobranca.id },
    select: { id: true },
  });
  await tx.origemFaturamentoSessao.create({
    data: {
      sessaoId: c.sessao.id,
      clinicaId: ator.clinicaId,
      tipo: "avulsa",
      eventoId: d.eventoId,
      versaoSessao: d.versaoSessao,
      cobrancaId: cobranca.id,
      itemCobrancaId: item.id,
      autorId: ator.id,
      chavePedido: d.chavePedido,
      pedidoHash,
      motivoVinculo: "emissao_avulsa_conferida",
      confirmacaoVinculo: true,
    },
  });
  try {
    await tx.eventoFinanceiro.create({
      data: {
        clinicaId: ator.clinicaId,
        atorId: ator.id,
        recurso: "origem_sessao",
        registroId: c.sessao.id,
        acao: "aplicar",
        correlacaoId: d.chavePedido,
      },
    });
  } catch {
    throw new AuditoriaFinanceiraIndisponivel();
  }
  return {
    sessaoId: c.sessao.id,
    eventoId: d.eventoId,
    versaoSessao: d.versaoSessao,
    cobrancaId: cobranca.id,
    itemCobrancaId: item.id,
    reutilizado: false,
  };
}
export function criarEmissaoAvulsaSessao(banco: PrismaClient) {
  return (ator: Solicitante, entrada: unknown) =>
    banco.$transaction((tx) => emitirAvulsaNaTransacao(tx, ator, entrada), { timeout: 20000 });
}
export function criarConferenciaEmissaoAvulsa(banco: PrismaClient) {
  return (ator: Solicitante, entrada: unknown) =>
    banco.$transaction((tx) => conferirEmissaoAvulsaNaTransacao(tx, ator, entrada), {
      timeout: 20000,
    });
}
