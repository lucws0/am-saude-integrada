import { createHash } from "node:crypto";
import type { Prisma, PrismaClient } from "../../../../shared/database/generated/prisma/client";
import {
  autorizar,
  carregarSujeito,
  type Solicitante,
} from "../../../../shared/auth/policies/servidor";
import { AcessoNegado } from "../../../../shared/auth/policies/erros";
import { travarRazao } from "../recebiveis";
import { AuditoriaFinanceiraIndisponivel } from "../precos";
import { ConflitoFaturamentoSessao } from "../../domain/concluir-sessao/decisao";
import {
  aprovarCorrecaoAvulsaSchema,
  efeitoCorrecaoAvulsa,
} from "../../domain/concluir-sessao/compensacao-avulsa";
type Tx = Prisma.TransactionClient;
async function auditar(
  tx: Tx,
  ator: Solicitante,
  recurso: "ajuste_origem_avulsa" | "compensacao_avulsa",
  registroId: string,
  correlacaoId: string,
) {
  try {
    await tx.eventoFinanceiro.create({
      data: {
        clinicaId: ator.clinicaId,
        atorId: ator.id,
        recurso,
        registroId,
        correlacaoId,
        acao: "aplicar",
      },
    });
  } catch {
    throw new AuditoriaFinanceiraIndisponivel();
  }
}
/** Aprova correção de cobertura; confirmação explícita conserva a cobrança avulsa integral. */
export function criarAprovacaoCorrecaoAvulsa(banco: PrismaClient) {
  return async (ator: Solicitante, entrada: unknown) => {
    const d = aprovarCorrecaoAvulsaSchema.parse(entrada),
      pedidoHash = createHash("sha256").update(JSON.stringify(d)).digest("hex");
    return banco.$transaction(async (tx) => {
      await autorizar(tx, ator, "financeiro", "alterar");
      await travarRazao(tx, ator.clinicaId);
      await autorizar(tx, ator, "financeiro", "alterar");
      if (!(await carregarSujeito(tx, ator)).perfis.includes("admin")) throw new AcessoNegado();
      const anterior = await tx.ajusteOrigemAvulsa.findFirst({
        where: { clinicaId: ator.clinicaId, autorizadorId: ator.id, chavePedido: d.chavePedido },
        select: { id: true, pedidoHash: true },
      });
      if (anterior) {
        if (anterior.pedidoHash !== pedidoHash)
          throw new ConflitoFaturamentoSessao(
            "Solicitação já utilizada com outra correção avulsa.",
          );
        return { id: anterior.id, reutilizado: true };
      }
      const origem = await tx.origemFaturamentoSessao.findFirst({
        where: { sessaoId: d.sessaoId, clinicaId: ator.clinicaId, tipo: "avulsa" },
        select: { sessaoId: true, cobrancaId: true },
      });
      if (!origem) throw new AcessoNegado();
      if (
        origem.cobrancaId &&
        (await tx.cancelamentoCobranca.findUnique({ where: { cobrancaId: origem.cobrancaId } }))
      )
        throw new ConflitoFaturamentoSessao(
          "Cobrança cancelada exige conciliação antes de aprovar outra correção de cobertura.",
        );
      await tx.$queryRaw`SELECT id FROM "Sessao" WHERE id=${d.sessaoId}::uuid AND "clinicaId"=${ator.clinicaId}::uuid FOR SHARE`;
      const s = await tx.sessao.findUniqueOrThrow({
        where: { id: d.sessaoId },
        select: { status: true, versao: true },
      });
      if (s.versao !== d.versaoSessao)
        throw new ConflitoFaturamentoSessao(
          "Sessão alterada. Confira novamente a correção avulsa.",
        );
      efeitoCorrecaoAvulsa({ anterior: s.status, destino: d.destino });
      const [atual] = await tx.$queryRaw<
        { id: string }[]
      >`SELECT a.id FROM "AjusteOrigemAvulsa" a WHERE a."sessaoId"=${d.sessaoId}::uuid AND a."clinicaId"=${ator.clinicaId}::uuid AND a."versaoSessao"=${d.versaoSessao} AND NOT EXISTS(SELECT 1 FROM "AjusteOrigemAvulsa" n WHERE n."anteriorId"=a.id)`;
      if ((atual?.id ?? null) !== (d.substituiId ?? null))
        throw new ConflitoFaturamentoSessao(
          "Aprovação avulsa atual difere da referência. Confira a substituição explícita.",
        );
      const { substituiId, ...dados } = d;
      const a = await tx.ajusteOrigemAvulsa.create({
        data: {
          ...dados,
          anteriorId: substituiId ?? null,
          clinicaId: ator.clinicaId,
          autorizadorId: ator.id,
          anterior: s.status,
          pedidoHash,
        },
      });
      await auditar(tx, ator, "ajuste_origem_avulsa", a.id, d.chavePedido);
      return { id: a.id, reutilizado: false };
    });
  };
}
/** Pré-condição da agenda; não aplica compensação nem lê conteúdo clínico. */
export async function temAprovacaoAvulsa(
  tx: Tx,
  ator: Solicitante,
  s: { id: string; status: string; versao: number },
  destino: string,
  aprovacaoEsperadaId?: string,
) {
  const [a] = await tx.$queryRaw<
    { id: string; autorizadorId: string }[]
  >`SELECT a.id,a."autorizadorId" FROM "AjusteOrigemAvulsa" a WHERE a."sessaoId"=${s.id}::uuid AND a."clinicaId"=${ator.clinicaId}::uuid AND a."versaoSessao"=${s.versao} AND a.anterior=${s.status} AND a.destino=${destino} AND a."manterCobranca" AND NOT EXISTS(SELECT 1 FROM "OrigemFaturamentoSessao" o JOIN "CancelamentoCobranca" c ON c."cobrancaId"=o."cobrancaId" WHERE o."sessaoId"=a."sessaoId") AND NOT EXISTS(SELECT 1 FROM "AjusteOrigemAvulsa" n WHERE n."anteriorId"=a.id)`;
  if (
    !a ||
    (aprovacaoEsperadaId !== undefined && a.id !== aprovacaoEsperadaId) ||
    (await tx.compensacaoOrigemAvulsa.findUnique({
      where: { ajusteId: a.id },
      select: { id: true },
    }))
  )
    return false;
  const [r] = await tx.$queryRaw<
    { autorizado: boolean }[]
  >`SELECT admin_correcao_avulsa(${a.autorizadorId}::uuid,${ator.clinicaId}::uuid) AS autorizado`;
  return r.autorizado;
}
/** Chamada após transição/outbox, na mesma transação da correção da agenda. */
export async function sincronizarCompensacaoAvulsa(
  tx: Tx,
  ator: Solicitante,
  sessaoId: string,
  transicaoId: string,
) {
  if (
    !(await tx.origemFaturamentoSessao.findFirst({
      where: { sessaoId, clinicaId: ator.clinicaId, tipo: "avulsa" },
      select: { sessaoId: true },
    }))
  )
    return;
  const t = await tx.transicaoSessao.findFirstOrThrow({
    where: { id: transicaoId, sessaoId, clinicaId: ator.clinicaId },
    select: { versao: true, anterior: true, atual: true },
  });
  const [a] = await tx.$queryRaw<
    { id: string }[]
  >`SELECT a.id FROM "AjusteOrigemAvulsa" a WHERE a."sessaoId"=${sessaoId}::uuid AND a."clinicaId"=${ator.clinicaId}::uuid AND a."versaoSessao"=${t.versao - 1} AND a.anterior=${t.anterior} AND a.destino=${t.atual} AND NOT EXISTS(SELECT 1 FROM "AjusteOrigemAvulsa" n WHERE n."anteriorId"=a.id)`;
  const e = await tx.outboxSessao.findUnique({
    where: { chaveNegocio: `correcao:${sessaoId}:${t.versao}` },
    select: { id: true },
  });
  if (!a || !e)
    throw new ConflitoFaturamentoSessao("Correção avulsa sem aprovação ou evento correspondente.");
  const c = await tx.compensacaoOrigemAvulsa.create({
    data: {
      clinicaId: ator.clinicaId,
      sessaoId,
      ajusteId: a.id,
      executorId: ator.id,
      transicaoId,
      eventoId: e.id,
      versaoSessao: t.versao,
      efeito: efeitoCorrecaoAvulsa({ anterior: t.anterior, destino: t.atual }),
    },
  });
  await auditar(tx, ator, "compensacao_avulsa", c.id, e.id);
}
