import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import type { Prisma, PrismaClient } from "../../../../shared/database/generated/prisma/client";
import type { Solicitante } from "../../../../shared/auth/policies/servidor";
import { autorizarPoliticaFaturamento } from "../politica-faturamento";
import { conferirEmissaoAvulsaNaTransacao } from "../concluir-sessao/emitir-avulsa";
import {
  ativarCondicoesSchema,
  salvarCondicoesSchema,
  condicoesSchema,
  conferirCondicoes,
  ConflitoAutomacaoAvulsa,
} from "../../domain/automacao-avulsas/condicoes";
type Tx = Prisma.TransactionClient;
type Configuracao = {
  id: string;
  eventoId: string;
  versao: number;
  condicoes: unknown;
  autorId: string;
  chavePedido: string;
  pedidoHash: string;
};
type ResumoConfiguracao = Pick<Configuracao, "id" | "eventoId" | "versao" | "condicoes"> & {
  ativacaoTecnicaRegistrada: boolean;
};
const hash = (v: unknown) => createHash("sha256").update(JSON.stringify(v)).digest("hex");
async function diagnosticar(tx: Tx, ator: Solicitante) {
  const [d] = await tx.$queryRaw<
    {
      itensSemOrigem: number;
      cobrancasSemItens: number;
      conflitoCoberturas: boolean;
      politicaGlobalAtiva: boolean;
    }[]
  >`
    SELECT (SELECT count(*)::int FROM itens_financeiros_sem_origem(${ator.clinicaId}::uuid)) AS "itensSemOrigem",
    (SELECT count(*)::int FROM "Cobranca" c WHERE c."clinicaId"=${ator.clinicaId}::uuid AND NOT EXISTS(SELECT 1 FROM "ItemCobranca" i WHERE i."cobrancaId"=c.id)) AS "cobrancasSemItens",
    conflito_mensal_cobertura_global(${ator.clinicaId}::uuid) AS "conflitoCoberturas",
    EXISTS(SELECT 1 FROM "PoliticaFaturamentoClinica" WHERE "clinicaId"=${ator.clinicaId}::uuid) AS "politicaGlobalAtiva"`;
  return {
    ...d,
    elegivel:
      d.politicaGlobalAtiva && !d.itensSemOrigem && !d.cobrancasSemItens && !d.conflitoCoberturas,
  };
}
async function carregar(tx: Tx, ator: Solicitante, id: string) {
  const [c] = await tx.$queryRaw<
    Configuracao[]
  >`SELECT * FROM "ConfiguracaoAutomacaoAvulsa" WHERE id=${id}::uuid AND "clinicaId"=${ator.clinicaId}::uuid`;
  if (!c) throw new ConflitoAutomacaoAvulsa("Configuração indisponível neste escopo.");
  const [nova] = await tx.$queryRaw<
    { id: string }[]
  >`SELECT id FROM "ConfiguracaoAutomacaoAvulsa" WHERE "clinicaId"=${ator.clinicaId}::uuid AND "eventoId"=${c.eventoId}::uuid AND versao>${c.versao}`;
  if (nova)
    throw new ConflitoAutomacaoAvulsa("Revisão substituída. Consulte a configuração atual.");
  return c;
}
export async function conferirConfiguracaoAutomacaoNaTransacao(
  tx: Tx,
  ator: Solicitante,
  c: Configuracao,
) {
  const condicoes = condicoesSchema.parse(c.condicoes);
  const atual = await conferirEmissaoAvulsaNaTransacao(tx, ator, {
    eventoId: condicoes.eventoId,
    pagador: condicoes.pagador,
    vencimento: condicoes.vencimento,
  });
  conferirCondicoes(condicoes, atual);
  const legado = await diagnosticar(tx, ator);
  return {
    configuracaoId: c.id,
    versao: c.versao,
    condicoes,
    legado,
    fonteConferida: hash({ id: c.id, versao: c.versao, condicoes, atual, legado }),
    elegivelAtivacaoTecnica: legado.elegivel,
    execucaoAutomaticaAutorizada: false as const,
  };
}
async function auditar(
  tx: Tx,
  ator: Solicitante,
  id: string,
  chave: string,
  acao: "criar" | "aplicar",
) {
  await tx.eventoAutomacaoAvulsa.create({
    data: {
      clinicaId: ator.clinicaId,
      atorId: ator.id,
      registroId: id,
      correlacaoId: chave,
      acao,
    },
  });
}
export function criarGestaoAutomacaoAvulsas(banco: PrismaClient) {
  const transacao = <T>(ator: Solicitante, executar: (tx: Tx) => Promise<T>) =>
    banco.$transaction(
      async (tx) => {
        await autorizarPoliticaFaturamento(tx, ator);
        return executar(tx);
      },
      { timeout: 20000 },
    );
  return {
    autorizar: (ator: Solicitante) => transacao(ator, async () => undefined),
    listar: (ator: Solicitante, entrada: unknown = {}) =>
      transacao(ator, async (tx) => {
        const d = z.strictObject({ depois: z.uuid().optional() }).parse(entrada);
        const cursor = d.depois ?? null;
        if (cursor) await carregar(tx, ator, cursor);
        const linhas = await tx.$queryRaw<
          ResumoConfiguracao[]
        >`SELECT c.id,c."eventoId",c.versao,c.condicoes,EXISTS(SELECT 1 FROM "AtivacaoAutomacaoAvulsa" a WHERE a."clinicaId"=c."clinicaId" AND a."configuracaoId"=c.id) AS "ativacaoTecnicaRegistrada" FROM "ConfiguracaoAutomacaoAvulsa" c WHERE c."clinicaId"=${ator.clinicaId}::uuid AND NOT EXISTS(SELECT 1 FROM "ConfiguracaoAutomacaoAvulsa" n WHERE n."clinicaId"=c."clinicaId" AND n."eventoId"=c."eventoId" AND n.versao>c.versao) AND (${cursor}::uuid IS NULL OR (c."criadoEm",c.id)<(SELECT p."criadoEm",p.id FROM "ConfiguracaoAutomacaoAvulsa" p WHERE p.id=${cursor}::uuid AND p."clinicaId"=${ator.clinicaId}::uuid)) ORDER BY c."criadoEm" DESC,c.id DESC LIMIT 21`;
        const configuracoes = linhas.slice(0, 20);
        return {
          legado: await diagnosticar(tx, ator),
          configuracoes,
          proximo: linhas.length > 20 ? configuracoes.at(-1)!.id : null,
          limite: 20,
          execucaoAutomaticaAutorizada: false,
        };
      }),
    salvar: (ator: Solicitante, entrada: unknown) =>
      transacao(ator, async (tx) => {
        const d = salvarCondicoesSchema.parse(entrada),
          pedidoHash = hash(d);
        const [anterior] = await tx.$queryRaw<
          Configuracao[]
        >`SELECT * FROM "ConfiguracaoAutomacaoAvulsa" WHERE "clinicaId"=${ator.clinicaId}::uuid AND "autorId"=${ator.id}::uuid AND "chavePedido"=${d.chavePedido}::uuid`;
        if (anterior) {
          if (anterior.pedidoHash !== pedidoHash)
            throw new ConflitoAutomacaoAvulsa("Chave usada com outras condições.");
          return { id: anterior.id, versao: anterior.versao, reutilizado: true };
        }
        const [ultima] = await tx.$queryRaw<
          { versao: number }[]
        >`SELECT versao FROM "ConfiguracaoAutomacaoAvulsa" WHERE "clinicaId"=${ator.clinicaId}::uuid AND "eventoId"=${d.condicoes.eventoId}::uuid ORDER BY versao DESC LIMIT 1`;
        if ((ultima?.versao ?? 0) !== d.versaoEsperada)
          throw new ConflitoAutomacaoAvulsa("Versão alterada. Atualize a configuração.");
        const id = randomUUID(),
          versao = d.versaoEsperada + 1;
        await conferirConfiguracaoAutomacaoNaTransacao(tx, ator, {
          id,
          eventoId: d.condicoes.eventoId,
          versao,
          condicoes: d.condicoes,
          autorId: ator.id,
          chavePedido: d.chavePedido,
          pedidoHash,
        });
        await tx.$executeRaw`INSERT INTO "ConfiguracaoAutomacaoAvulsa" (id,"clinicaId","eventoId",versao,condicoes,"autorId","chavePedido","pedidoHash") VALUES (${id}::uuid,${ator.clinicaId}::uuid,${d.condicoes.eventoId}::uuid,${versao},${JSON.stringify(d.condicoes)}::jsonb,${ator.id}::uuid,${d.chavePedido}::uuid,${pedidoHash})`;
        await auditar(tx, ator, id, d.chavePedido, "criar");
        return { id, versao, reutilizado: false };
      }),
    conferir: (ator: Solicitante, id: string) =>
      transacao(ator, async (tx) =>
        conferirConfiguracaoAutomacaoNaTransacao(tx, ator, await carregar(tx, ator, id)),
      ),
    ativar: (ator: Solicitante, entrada: unknown) =>
      transacao(ator, async (tx) => {
        const d = ativarCondicoesSchema.parse(entrada),
          pedidoHash = hash(d);
        const [anterior] = await tx.$queryRaw<
          { id: string; pedidoHash: string }[]
        >`SELECT id,"pedidoHash" FROM "AtivacaoAutomacaoAvulsa" WHERE "clinicaId"=${ator.clinicaId}::uuid AND "autorId"=${ator.id}::uuid AND "chavePedido"=${d.chavePedido}::uuid`;
        if (anterior) {
          if (anterior.pedidoHash !== pedidoHash)
            throw new ConflitoAutomacaoAvulsa("Chave de ativação divergente.");
          return { id: anterior.id, reutilizado: true, execucaoAutomaticaAutorizada: false };
        }
        const c = await conferirConfiguracaoAutomacaoNaTransacao(
          tx,
          ator,
          await carregar(tx, ator, d.configuracaoId),
        );
        const [ativada] = await tx.$queryRaw<
          { id: string }[]
        >`SELECT id FROM "AtivacaoAutomacaoAvulsa" WHERE "clinicaId"=${ator.clinicaId}::uuid AND "configuracaoId"=${d.configuracaoId}::uuid`;
        if (ativada) throw new ConflitoAutomacaoAvulsa("Revisão já ativada por outro pedido.");
        if (!c.elegivelAtivacaoTecnica || c.fonteConferida !== d.fonteConferida)
          throw new ConflitoAutomacaoAvulsa(
            "Fonte alterada ou legado pendente. Confira novamente.",
          );
        const id = randomUUID();
        await tx.$executeRaw`INSERT INTO "AtivacaoAutomacaoAvulsa" (id,"clinicaId","configuracaoId","autorId","chavePedido","pedidoHash","fonteConferida") VALUES (${id}::uuid,${ator.clinicaId}::uuid,${d.configuracaoId}::uuid,${ator.id}::uuid,${d.chavePedido}::uuid,${pedidoHash},${d.fonteConferida})`;
        await auditar(tx, ator, id, d.chavePedido, "aplicar");
        return { id, reutilizado: false, execucaoAutomaticaAutorizada: false };
      }),
  };
}
