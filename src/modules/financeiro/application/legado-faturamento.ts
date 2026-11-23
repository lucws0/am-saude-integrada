import { z } from "zod";
import { Prisma, type PrismaClient } from "../../../shared/database/generated/prisma/client";
import type { Solicitante } from "../../../shared/auth/policies/servidor";
import { AcessoNegado } from "../../../shared/auth/policies/erros";
import {
  autorizarPoliticaFaturamento,
  criarConferenciaPoliticaFaturamento,
} from "./politica-faturamento";
import { consultarSaldos } from "./recebiveis";
import { classificarCandidataAvulsa } from "../domain/concluir-sessao/conferencia-avulsa";
const uuid = z.uuid().transform((v) => v.toLowerCase());
const consulta = z.strictObject({ pacienteId: uuid.optional(), depois: uuid.optional() });
/** Diagnóstico administrativo de itens sem origem; não encontra sessão por inferência nem autoriza ativação. */
export function criarConsultaLegadoFaturamento(banco: PrismaClient) {
  return (ator: Solicitante, entrada: unknown) =>
    banco.$transaction(
      async (tx) => {
        await autorizarPoliticaFaturamento(tx, ator);
        const d = consulta.parse(entrada);
        if (
          d.pacienteId &&
          !(await tx.paciente.findFirst({
            where: { id: d.pacienteId, clinicaId: ator.clinicaId },
            select: { id: true },
          }))
        )
          throw new AcessoNegado();
        const base = Prisma.sql`FROM itens_financeiros_sem_origem(${ator.clinicaId}::uuid) x
    JOIN "ItemCobranca" i ON i.id=x.id JOIN "Cobranca" c ON c.id=x."cobrancaId" AND c."clinicaId"=${ator.clinicaId}::uuid
    JOIN "SnapshotPreco" p ON p.id=i."snapshotPrecoId" AND p."clinicaId"=c."clinicaId"
    JOIN "Paciente" pa ON pa.id=c."pacienteId" AND pa."clinicaId"=c."clinicaId"
    JOIN "Servico" se ON se.id=p."servicoId" AND se."clinicaId"=c."clinicaId"
    JOIN "Profissional" pr ON pr.id=p."profissionalId" AND pr."clinicaId"=c."clinicaId"
    WHERE true ${d.pacienteId ? Prisma.sql`AND c."pacienteId"=${d.pacienteId}::uuid` : Prisma.empty}`;
        if (d.depois) {
          const cursor = await tx.$queryRaw<
            { id: string }[]
          >`SELECT i.id ${base} AND i.id=${d.depois}::uuid`;
          if (!cursor.length) throw new AcessoNegado();
        }
        const linhas = await tx.$queryRaw<
          {
            itemId: string;
            cobrancaId: string;
            pacienteId: string;
            pacienteNome: string;
            servicoId: string;
            servicoNome: string;
            profissionalId: string;
            profissionalNome: string;
            instante: string;
            valorItemCentavos: number;
            quantidade: number;
            totalItens: number;
          }[]
        >`
    SELECT i.id "itemId",c.id "cobrancaId",c."pacienteId",pa.nome "pacienteNome",p."servicoId",se.nome "servicoNome",p."profissionalId",pr.nome "profissionalNome",p.conteudo->>'instante' instante,i."valorCentavos" "valorItemCentavos",i.quantidade,(SELECT count(*)::int FROM "ItemCobranca" todos WHERE todos."cobrancaId"=c.id) "totalItens"
    ${base}
    ${d.depois ? Prisma.sql`AND (c."criadoEm",c.id,i.ordem)<(SELECT c0."criadoEm",c0.id,i0.ordem FROM "ItemCobranca" i0 JOIN "Cobranca" c0 ON c0.id=i0."cobrancaId" WHERE i0.id=${d.depois}::uuid)` : Prisma.empty}
    ORDER BY c."criadoEm" DESC,c.id DESC,i.ordem DESC LIMIT 21`;
        const pagina = linhas.slice(0, 20);
        const cobrancas = await tx.cobranca.findMany({
          where: {
            clinicaId: ator.clinicaId,
            id: { in: [...new Set(pagina.map((i) => i.cobrancaId))] },
          },
        });
        const { hoje, saldos } = await consultarSaldos(tx, ator, cobrancas);
        return {
          certificaLegado: false as const,
          ativacaoAutorizada: false as const,
          dataReferencia: hoje,
          itens: pagina.map((i) => {
            const c = cobrancas.find((c) => c.id === i.cobrancaId)!,
              saldo = saldos.get(c.id)!;
            return {
              ...i,
              ...classificarCandidataAvulsa({
                quantidade: i.quantidade,
                totalItens: i.totalItens,
                estado: saldo.estado,
              }),
              cobranca: {
                estado: saldo.estado,
                vencimento: c.vencimento.toISOString().slice(0, 10),
                brutoCentavos: c.brutoCentavos,
                descontoCentavos: c.descontoCentavos,
                liquidoCentavos: c.liquidoCentavos,
                recebidoCentavos: saldo.recebidoCentavos,
                saldoCentavos: saldo.saldoCentavos,
              },
            };
          }),
          proximo: linhas.length > 20 ? pagina.at(-1)!.itemId : null,
        };
      },
      { timeout: 20000 },
    );
}

export function criarResumoLegadoFaturamento(banco: PrismaClient) {
  return async (ator: Solicitante) => {
    const c = await criarConferenciaPoliticaFaturamento(banco)(ator);
    return {
      politicaAtiva: c.ativada !== null,
      itensSemOrigem: c.itensSemOrigem,
      cobrancasSemItens: c.cobrancasSemItens,
      conflitoCoberturas: c.conflitoCoberturas,
      semPendenciasDetectadas: c.podeAtivar,
      ativacaoAutorizada: false as const,
    };
  };
}
export type ListaLegadoFaturamento = Awaited<
  ReturnType<ReturnType<typeof criarConsultaLegadoFaturamento>>
>;
export type ResumoLegadoFaturamento = Awaited<
  ReturnType<ReturnType<typeof criarResumoLegadoFaturamento>>
>;
