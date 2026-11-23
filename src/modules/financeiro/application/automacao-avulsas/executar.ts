import { createHash, randomUUID } from "node:crypto";
import type { Prisma } from "../../../../shared/database/generated/prisma/client";
import {
  autorizar,
  carregarSujeito,
  type Solicitante,
} from "../../../../shared/auth/policies/servidor";
import { AcessoNegado } from "../../../../shared/auth/policies/erros";
import { ConflitoFaturamentoSessao } from "../../domain/concluir-sessao/decisao";
import { conferirConfiguracaoAutomacaoNaTransacao } from "./gestao";
import { emitirAvulsaNaTransacao } from "../concluir-sessao/emitir-avulsa";
import { travarRazao } from "../recebiveis";
import { AuditoriaFinanceiraIndisponivel } from "../precos";

/** UUID determinístico v8: clínica/evento/revisão identificam um único comando. */
export function chaveEmissaoAutomatica(
  clinicaId: string,
  eventoId: string,
  configuracaoId: string,
) {
  const h = createHash("sha256")
    .update(JSON.stringify(["automacao-avulsas:v1", clinicaId, eventoId, configuracaoId]))
    .digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-8${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

/** Chamado exclusivamente após a preparação no consumidor. Não abre outra transação. */
export async function emitirAutomacaoAvulsaNaTransacao(
  tx: Prisma.TransactionClient,
  ator: Solicitante,
  eventoId: string,
) {
  await autorizar(tx, ator, "financeiro", "criar");
  await travarRazao(tx, ator.clinicaId);
  await autorizar(tx, ator, "financeiro", "alterar");
  if (!(await carregarSujeito(tx, ator)).perfis.includes("admin")) throw new AcessoNegado();
  const evento = await tx.outboxSessao.findFirst({
    where: { id: eventoId, clinicaId: ator.clinicaId },
    select: { sessaoId: true, tipo: true },
  });
  if (!evento || evento.tipo !== "sessao_concluida") throw new AcessoNegado();
  await tx.$queryRaw`SELECT id FROM "Sessao" WHERE id=${evento.sessaoId}::uuid AND "clinicaId"=${ator.clinicaId}::uuid FOR SHARE`;
  const [c] = await tx.$queryRaw<
    {
      id: string;
      eventoId: string;
      versao: number;
      condicoes: unknown;
      autorId: string;
      chavePedido: string;
      pedidoHash: string;
      ativacaoId: string | null;
      ativadorId: string | null;
      fonteConferida: string | null;
    }[]
  >`SELECT c.*,a.id AS "ativacaoId",a."autorId" AS "ativadorId",a."fonteConferida" FROM "ConfiguracaoAutomacaoAvulsa" c LEFT JOIN "AtivacaoAutomacaoAvulsa" a ON a."configuracaoId"=c.id AND a."clinicaId"=c."clinicaId" WHERE c."clinicaId"=${ator.clinicaId}::uuid AND c."eventoId"=${eventoId}::uuid ORDER BY c.versao DESC LIMIT 1 FOR SHARE OF c`;
  if (!c?.ativacaoId || !c.ativadorId || !c.fonteConferida)
    throw new ConflitoFaturamentoSessao("Evento sem condições vigentes explicitamente ativadas.");
  // A assinatura histórica não preserva a autorização de um administrador revogado.
  for (const id of new Set([c.autorId, c.ativadorId])) {
    if (!(await carregarSujeito(tx, { id, clinicaId: ator.clinicaId })).perfis.includes("admin"))
      throw new AcessoNegado();
  }
  const conferencia = await conferirConfiguracaoAutomacaoNaTransacao(tx, ator, c);
  if (!conferencia.elegivelAtivacaoTecnica || conferencia.fonteConferida !== c.fonteConferida)
    throw new ConflitoFaturamentoSessao(
      "Fonte da ativação obsoleta ou legado pendente. Reconcilie e registre nova revisão.",
    );
  const d = conferencia.condicoes;
  const chavePedido = chaveEmissaoAutomatica(ator.clinicaId, eventoId, c.id);
  const resultado = await emitirAvulsaNaTransacao(tx, ator, {
    eventoId,
    chavePedido,
    versaoSessao: d.versaoSessao,
    regraConferidaId: d.regraPrecoId,
    valorConferidoCentavos: d.valorCentavos,
    pagador: d.pagador,
    vencimento: d.vencimento,
    confirmarEmissao: true,
    confirmarAusenciaCobranca: true,
  });
  const execucaoId = randomUUID();
  await tx.$executeRaw`INSERT INTO "ExecucaoAutomacaoAvulsa" (id,"clinicaId","configuracaoId","ativacaoId","eventoId","sessaoId","cobrancaId","itemCobrancaId","atorId","chavePedido","fonteConferida") VALUES (${execucaoId}::uuid,${ator.clinicaId}::uuid,${c.id}::uuid,${c.ativacaoId}::uuid,${eventoId}::uuid,${evento.sessaoId}::uuid,${resultado.cobrancaId}::uuid,${resultado.itemCobrancaId}::uuid,${ator.id}::uuid,${chavePedido}::uuid,${c.fonteConferida})`;
  try {
    await tx.$executeRaw`INSERT INTO "EventoExecucaoAutomacaoAvulsa" ("clinicaId","atorId","execucaoId","correlacaoId") VALUES (${ator.clinicaId}::uuid,${ator.id}::uuid,${execucaoId}::uuid,${chavePedido}::uuid)`;
  } catch {
    throw new AuditoriaFinanceiraIndisponivel();
  }
  return resultado;
}
