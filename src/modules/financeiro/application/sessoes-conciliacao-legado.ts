import { z } from "zod";
import { Prisma, type PrismaClient } from "../../../shared/database/generated/prisma/client";
import type { Solicitante } from "../../../shared/auth/policies/servidor";
import { AcessoNegado } from "../../../shared/auth/policies/erros";
import { autorizarPoliticaFaturamento } from "./politica-faturamento";
import { conferirAvulsaNaTransacao } from "./concluir-sessao/conferir-avulsa";
import { ConflitoFaturamentoSessao } from "../domain/concluir-sessao/decisao";

const id = z.uuid().transform((v) => v.toLowerCase());
const consulta = z.strictObject({
  itemCobrancaId: id,
  depois: z.string().min(1).max(86).optional(),
});
const cursor = z.tuple([id, id, z.coerce.number().int().min(2).max(2147483646)]);

/** Somente contexto administrativo; nenhuma sessão é escolhida ou vinculada por inferência. */
export function criarConsultaSessoesConciliacaoLegado(banco: PrismaClient) {
  return (ator: Solicitante, entrada: unknown) =>
    banco.$transaction(
      async (tx) => {
        await autorizarPoliticaFaturamento(tx, ator);
        const d = consulta.parse(entrada);
        const [item] = await tx.$queryRaw<
          {
            itemId: string;
            cobrancaId: string;
            pacienteId: string;
            pacienteNome: string;
            servicoId: string;
            servicoNome: string;
            profissionalId: string;
            profissionalNome: string;
            quantidade: number;
            totalItens: number;
            cancelada: boolean;
          }[]
        >`
        SELECT i.id "itemId",c.id "cobrancaId",c."pacienteId",pa.nome "pacienteNome",
        p."servicoId",se.nome "servicoNome",p."profissionalId",pr.nome "profissionalNome",
        i.quantidade,(SELECT count(*)::int FROM "ItemCobranca" WHERE "cobrancaId"=c.id) "totalItens",
        EXISTS(SELECT 1 FROM "CancelamentoCobranca" WHERE "cobrancaId"=c.id) cancelada
        FROM itens_financeiros_sem_origem(${ator.clinicaId}::uuid) x
        JOIN "ItemCobranca" i ON i.id=x.id
        JOIN "Cobranca" c ON c.id=i."cobrancaId" AND c."clinicaId"=${ator.clinicaId}::uuid
        JOIN "SnapshotPreco" p ON p.id=i."snapshotPrecoId" AND p."clinicaId"=c."clinicaId"
        JOIN "Paciente" pa ON pa.id=c."pacienteId" AND pa."clinicaId"=c."clinicaId"
        JOIN "Servico" se ON se.id=p."servicoId" AND se."clinicaId"=c."clinicaId"
        JOIN "Profissional" pr ON pr.id=p."profissionalId" AND pr."clinicaId"=c."clinicaId"
        WHERE i.id=${d.itemCobrancaId}::uuid`;
        if (!item) throw new AcessoNegado();
        if (item.cancelada || item.quantidade !== 1 || item.totalItens !== 1)
          throw new ConflitoFaturamentoSessao(
            "O item exige tratamento específico antes de selecionar uma sessão.",
          );
        const base = Prisma.sql`FROM "Sessao" s
        JOIN "OutboxSessao" e ON e."sessaoId"=s.id AND e."clinicaId"=s."clinicaId"
          AND e.tipo='sessao_concluida' AND e."versaoSessao"=s.versao
          AND e."chaveNegocio"='conclusao:'||s.id::text
        JOIN "Clinica" cl ON cl.id=s."clinicaId"
        WHERE s."clinicaId"=${ator.clinicaId}::uuid
          AND s."pacienteId"=${item.pacienteId}::uuid AND s."servicoId"=${item.servicoId}::uuid
          AND s."profissionalId"=${item.profissionalId}::uuid AND s.status='compareceu'
          AND NOT EXISTS(SELECT 1 FROM "OrigemFaturamentoSessao" o WHERE o."sessaoId"=s.id)
          AND NOT EXISTS(SELECT 1 FROM (SELECT DISTINCT ON ("pacoteId") tipo FROM "MovimentoPacote"
            WHERE "sessaoId"=s.id AND "clinicaId"=s."clinicaId" ORDER BY "pacoteId",sequencia DESC) m
            WHERE m.tipo IN ('reserva','consumo'))
          AND NOT EXISTS(SELECT 1 FROM "ContratoMensalidade" c
            LEFT JOIN "EncerramentoMensalidade" f ON f."contratoId"=c.id
            WHERE c."clinicaId"=s."clinicaId"
              AND (c."pacienteId",c."servicoId",c."profissionalId")=(s."pacienteId",s."servicoId",s."profissionalId")
              AND c."iniciaEm"<=(s.inicio AT TIME ZONE cl."fusoHorario")::date
              AND (LEAST(c."terminaEm",f."encerraEm") IS NULL OR LEAST(c."terminaEm",f."encerraEm")>=(s.inicio AT TIME ZONE cl."fusoHorario")::date))`;
        let sessaoDepois: string | undefined;
        if (d.depois) {
          const [itemCursor, sessaoCursor, versao] = cursor.parse(d.depois.split("."));
          if (itemCursor !== item.itemId) throw new AcessoNegado();
          const linhas = await tx.$queryRaw<{ id: string }[]>`SELECT s.id ${base}
          AND s.id=${sessaoCursor}::uuid AND s.versao=${versao}`;
          if (!linhas.length) throw new AcessoNegado();
          sessaoDepois = sessaoCursor;
        }
        const linhas = await tx.$queryRaw<
          {
            id: string;
            eventoId: string;
            inicio: Date;
            fim: Date;
            versao: number;
          }[]
        >`SELECT s.id,e.id "eventoId",s.inicio,s.fim,s.versao ${base}
        ${sessaoDepois ? Prisma.sql`AND (s.inicio,s.id)<(SELECT inicio,id FROM "Sessao" WHERE id=${sessaoDepois}::uuid)` : Prisma.empty}
        ORDER BY s.inicio DESC,s.id DESC LIMIT 21`;
        // Reconferir inclusive o marcador da próxima página pela regra compartilhada.
        for (const s of linhas)
          await conferirAvulsaNaTransacao(tx, ator, {
            eventoId: s.eventoId,
            itemCobrancaId: item.itemId,
          });
        const { fusoHorario } = await tx.clinica.findUniqueOrThrow({
          where: { id: ator.clinicaId },
          select: { fusoHorario: true },
        });
        const pagina = linhas.slice(0, 20),
          ultimo = pagina.at(-1);
        return {
          contexto: {
            itemId: item.itemId,
            cobrancaId: item.cobrancaId,
            pacienteId: item.pacienteId,
            pacienteNome: item.pacienteNome,
            servicoId: item.servicoId,
            servicoNome: item.servicoNome,
            profissionalId: item.profissionalId,
            profissionalNome: item.profissionalNome,
          },
          fusoHorario,
          conferenciaObrigatoria: true as const,
          vinculoAutomaticoAutorizado: false as const,
          ativacaoAutorizada: false as const,
          itens: pagina.map((s) => ({
            ...s,
            inicio: s.inicio.toISOString(),
            fim: s.fim.toISOString(),
          })),
          proximo:
            linhas.length > 20 && ultimo ? `${item.itemId}.${ultimo.id}.${ultimo.versao}` : null,
        };
      },
      { timeout: 20000 },
    );
}
export type ListaSessoesConciliacaoLegado = Awaited<
  ReturnType<ReturnType<typeof criarConsultaSessoesConciliacaoLegado>>
>;
