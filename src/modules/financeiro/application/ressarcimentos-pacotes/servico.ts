import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { Prisma, PrismaClient } from "../../../../shared/database/generated/prisma/client";
import {
  autorizar,
  carregarSujeito,
  type Solicitante,
} from "../../../../shared/auth/policies/servidor";
import { AcessoNegado } from "../../../../shared/auth/policies/erros";
import { travarRazao } from "../recebiveis";
import {
  aprovarSchema,
  solicitarSchema,
  consultaSchema,
  hashConteudo,
  conferirTeto,
  ConflitoRessarcimento,
} from "../../domain/ressarcimentos-pacotes/contratos";
import { carregarFontes } from "./fontes";
export type RegistroProposta = {
  id: string;
  pacoteId: string;
  versao: number;
  fonteHash: string;
  propostaHash: string;
  conteudo: Prisma.JsonValue;
  criadoEm: string;
  aprovacaoId: string | null;
};
type Replay = { id: string; pedidoHash: string };
export async function exigirAdminRessarcimento(tx: Prisma.TransactionClient, ator: Solicitante) {
  await autorizar(tx, ator, "financeiro", "ler");
  if (!(await carregarSujeito(tx, ator)).perfis.includes("admin")) throw new AcessoNegado();
}
async function preparar(tx: Prisma.TransactionClient, ator: Solicitante) {
  await exigirAdminRessarcimento(tx, ator);
  await travarRazao(tx, ator.clinicaId);
  await exigirAdminRessarcimento(tx, ator);
}
async function historico(tx: Prisma.TransactionClient, ator: Solicitante, pacoteId: string) {
  return tx.$queryRaw<
    RegistroProposta[]
  >`SELECT p.id,p."pacoteId",p.versao,p."fonteHash",p."propostaHash",p.conteudo,p."criadoEm"::text AS "criadoEm",a.id AS "aprovacaoId"
    FROM "PropostaRessarcimentoPacote" p LEFT JOIN "AprovacaoRessarcimentoPacote" a ON a."propostaId"=p.id AND a."clinicaId"=p."clinicaId"
    WHERE p."clinicaId"=${ator.clinicaId}::uuid AND p."pacoteId"=${pacoteId}::uuid ORDER BY p.versao DESC LIMIT 20`;
}
async function auditar(
  tx: Prisma.TransactionClient,
  ator: Solicitante,
  registroId: string,
  correlacaoId: string,
  acao: "solicitar" | "aprovar",
) {
  // Auditoria própria: evita alargar o catálogo/guards compartilhados de EventoFinanceiro.
  await tx.$executeRaw`INSERT INTO "AuditoriaRessarcimentoPacote" ("clinicaId","atorId","registroId","correlacaoId",acao) VALUES (${ator.clinicaId}::uuid,${ator.id}::uuid,${registroId}::uuid,${correlacaoId}::uuid,${acao})`;
}
function validarReplay(linha: Replay | undefined, hash: string) {
  if (linha && linha.pedidoHash !== hash)
    throw new ConflitoRessarcimento("PEDIDO_DIVERGENTE", "Chave já utilizada com outro conteúdo.");
  return linha;
}
export function criarRessarcimentosPacotes(banco: PrismaClient) {
  return {
    async conferir(ator: Solicitante, entrada: unknown) {
      const d = consultaSchema.parse(entrada);
      return banco.$transaction(
        async (tx) => {
          await preparar(tx, ator);
          const fonte = await carregarFontes(tx, ator, d.pacoteId);
          const propostas = await historico(tx, ator, d.pacoteId);
          return {
            ...fonte,
            propostas: propostas.map((p) => {
              const pedido = z.object({ pedido: solicitarSchema }).parse(p.conteudo).pedido;
              return {
                ...p,
                resumo: {
                  valorSolicitadoCentavos: pedido.valorSolicitadoCentavos,
                  motivo: pedido.motivo,
                  referenciaParecer: pedido.referenciaParecer,
                  parecerHash: pedido.parecerHash,
                  condicoes: pedido.condicoes,
                },
                fonteObsoleta: p.fonteHash !== fonte.fonteHash,
                superada: p.versao !== propostas[0]?.versao,
                estado: p.aprovacaoId ? ("proposta_aprovada" as const) : ("solicitada" as const),
                aplicada: false as const,
                dinheiroDevolvido: false as const,
              };
            }),
            proximoHistorico:
              propostas.length === 20
                ? "Histórico limitado às últimas 20 versões; anteriores preservadas no banco."
                : null,
          };
        },
        { timeout: 15000 },
      );
    },
    async solicitar(ator: Solicitante, entrada: unknown) {
      const d = solicitarSchema.parse(entrada),
        pedidoHash = hashConteudo(d);
      return banco.$transaction(
        async (tx) => {
          await preparar(tx, ator);
          const [replay] = await tx.$queryRaw<
            Replay[]
          >`SELECT id,"pedidoHash" FROM "PropostaRessarcimentoPacote" WHERE "clinicaId"=${ator.clinicaId}::uuid AND "autorId"=${ator.id}::uuid AND "chavePedido"=${d.chavePedido}::uuid`;
          if (validarReplay(replay, pedidoHash))
            return { id: replay.id, reutilizado: true, aplicada: false };
          const fonte = await carregarFontes(tx, ator, d.pacoteId);
          if (fonte.fonteHash !== d.fonteHash)
            throw new ConflitoRessarcimento(
              "FONTE_OBSOLETA",
              "Contrato, unidades, recebimentos ou repasses mudaram. Confira novamente.",
            );
          const [ultima] = await historico(tx, ator, d.pacoteId);
          if ((ultima?.versao ?? 0) !== d.versaoAnterior)
            throw new ConflitoRessarcimento(
              "VERSAO_OBSOLETA",
              "Existe proposta mais recente. Confira antes de versionar.",
            );
          conferirTeto(d.valorSolicitadoCentavos, fonte.limites.tetoExternoCentavos);
          const conteudo = {
            pedido: d,
            conferencia: fonte,
            natureza: "proposta_sem_efeito_financeiro",
            politicaComercial: "ausente",
            parecer: "referencia_e_hash_declarados_pelo_admin_nao_verificacao_do_documento_externo",
          };
          const propostaHash = hashConteudo(conteudo),
            id = randomUUID(),
            versao = d.versaoAnterior + 1;
          await tx.$executeRaw`INSERT INTO "PropostaRessarcimentoPacote" (id,"clinicaId","pacoteId","autorId","chavePedido","pedidoHash",versao,"fonteHash","propostaHash","valorSolicitadoCentavos","tetoExternoCentavos",conteudo) VALUES (${id}::uuid,${ator.clinicaId}::uuid,${d.pacoteId}::uuid,${ator.id}::uuid,${d.chavePedido}::uuid,${pedidoHash},${versao},${d.fonteHash},${propostaHash},${d.valorSolicitadoCentavos},${fonte.limites.tetoExternoCentavos},${JSON.stringify(conteudo)}::jsonb)`;
          await auditar(tx, ator, id, d.chavePedido, "solicitar");
          return { id, versao, propostaHash, reutilizado: false, aplicada: false };
        },
        { timeout: 15000 },
      );
    },
    async aprovar(ator: Solicitante, entrada: unknown) {
      const d = aprovarSchema.parse(entrada),
        pedidoHash = hashConteudo(d);
      return banco.$transaction(
        async (tx) => {
          await preparar(tx, ator);
          const [replay] = await tx.$queryRaw<
            Replay[]
          >`SELECT id,"pedidoHash" FROM "AprovacaoRessarcimentoPacote" WHERE "clinicaId"=${ator.clinicaId}::uuid AND "autorId"=${ator.id}::uuid AND "chavePedido"=${d.chavePedido}::uuid`;
          // Replay recupera resultado histórico; nunca revalida ou aplica dinheiro.
          if (validarReplay(replay, pedidoHash))
            return { id: replay.id, reutilizado: true, aplicada: false };
          const fonte = await carregarFontes(tx, ator, d.pacoteId);
          const [p] = await historico(tx, ator, d.pacoteId);
          if (!p || p.id !== d.propostaId || p.versao !== d.versao)
            throw new ConflitoRessarcimento(
              "VERSAO_OBSOLETA",
              "Aprovação exige a última versão persistida.",
            );
          if (p.fonteHash !== fonte.fonteHash || d.fonteHash !== fonte.fonteHash)
            throw new ConflitoRessarcimento(
              "FONTE_OBSOLETA",
              "A fonte mudou desde a solicitação. Prepare nova versão.",
            );
          if (
            p.propostaHash !== d.propostaHash ||
            hashConteudo(p.conteudo) !== p.propostaHash ||
            d.referenciaConferida !== `${p.id}/v${p.versao}`
          )
            throw new ConflitoRessarcimento(
              "REFERENCIA_DIVERGENTE",
              "Confira ID, versão e hash da proposta preservada.",
            );
          if (p.aprovacaoId)
            throw new ConflitoRessarcimento(
              "JA_APROVADA",
              "Esta versão já tem aprovação explícita.",
            );
          const id = randomUUID();
          await tx.$executeRaw`INSERT INTO "AprovacaoRessarcimentoPacote" (id,"clinicaId","propostaId","autorId","chavePedido","pedidoHash","fonteHash","propostaHash","referenciaConferida") VALUES (${id}::uuid,${ator.clinicaId}::uuid,${p.id}::uuid,${ator.id}::uuid,${d.chavePedido}::uuid,${pedidoHash},${d.fonteHash},${d.propostaHash},${d.referenciaConferida})`;
          await auditar(tx, ator, id, d.chavePedido, "aprovar");
          return { id, reutilizado: false, aplicada: false };
        },
        { timeout: 15000 },
      );
    },
  };
}
export type DetalheRessarcimento = Awaited<
  ReturnType<ReturnType<typeof criarRessarcimentosPacotes>["conferir"]>
>;
