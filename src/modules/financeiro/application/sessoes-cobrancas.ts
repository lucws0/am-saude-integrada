import { z } from "zod";
import { Prisma, type PrismaClient } from "../../../shared/database/generated/prisma/client";
import { autorizar, type Solicitante } from "../../../shared/auth/policies/servidor";
import { AcessoNegado } from "../../../shared/auth/policies/erros";
import { contextoPaciente } from "./cobrancas";
import { travarRazao } from "./recebiveis";
import { conferirEmissaoAvulsaNaTransacao } from "./concluir-sessao/emitir-avulsa";
const uuid = z.uuid().transform((v) => v.toLowerCase());
const consulta = z.strictObject({ pacienteId: uuid, depois: uuid.optional() });
/** A consulta exige as mesmas permissões da composição com origem, sem alterar valores. */
export async function autorizarSessoesCobrancas(tx: Prisma.TransactionClient, ator: Solicitante) {
  await autorizar(tx, ator, "financeiro", "listar");
  await autorizar(tx, ator, "financeiro", "criar");
  await autorizar(tx, ator, "financeiro", "alterar");
}
export function criarConsultaSessoesCobrancas(banco: PrismaClient) {
  return {
    listar(ator: Solicitante, entrada: unknown) {
      return banco.$transaction(
        async (tx) => {
          await autorizarSessoesCobrancas(tx, ator);
          const d = consulta.parse(entrada);
          await travarRazao(tx, ator.clinicaId);
          await autorizarSessoesCobrancas(tx, ator);
          await contextoPaciente(tx, ator, d.pacienteId, null);
          const base = Prisma.sql`FROM "Sessao" s
          JOIN "OutboxSessao" e ON e."sessaoId"=s.id AND e."clinicaId"=s."clinicaId" AND e.tipo='sessao_concluida' AND e."versaoSessao"=s.versao
          JOIN "Profissional" p ON p.id=s."profissionalId" AND p."clinicaId"=s."clinicaId" AND p.ativo
          JOIN "Servico" v ON v.id=s."servicoId" AND v."clinicaId"=s."clinicaId" AND v.ativo
          JOIN "Clinica" cl ON cl.id=s."clinicaId"
          WHERE s."clinicaId"=${ator.clinicaId}::uuid AND s."pacienteId"=${d.pacienteId}::uuid
          AND s.status='compareceu' AND e."chaveNegocio"='conclusao:'||s.id::text
          AND NOT EXISTS(SELECT 1 FROM "OrigemFaturamentoSessao" o WHERE o."sessaoId"=s.id)
          AND NOT EXISTS(SELECT 1 FROM (SELECT DISTINCT ON ("pacoteId") tipo FROM "MovimentoPacote" WHERE "sessaoId"=s.id AND "clinicaId"=s."clinicaId" ORDER BY "pacoteId",sequencia DESC) m WHERE m.tipo IN ('reserva','consumo'))
          AND NOT manual_pendente_conclusao(s.id,s."clinicaId")
          AND NOT EXISTS(SELECT 1 FROM "ContratoMensalidade" c LEFT JOIN "EncerramentoMensalidade" f ON f."contratoId"=c.id WHERE c."clinicaId"=s."clinicaId" AND (c."pacienteId",c."servicoId",c."profissionalId")=(s."pacienteId",s."servicoId",s."profissionalId") AND c."iniciaEm"<=(s.inicio AT TIME ZONE cl."fusoHorario")::date AND (LEAST(c."terminaEm",f."encerraEm") IS NULL OR LEAST(c."terminaEm",f."encerraEm")>=(s.inicio AT TIME ZONE cl."fusoHorario")::date))`;
          if (d.depois) {
            const cursor = await tx.$queryRaw<
              { id: string }[]
            >`SELECT s.id ${base} AND s.id=${d.depois}::uuid`;
            if (!cursor.length) throw new AcessoNegado();
          }
          const linhas = await tx.$queryRaw<
            {
              id: string;
              eventoId: string;
              inicio: Date;
              fim: Date;
              versao: number;
              servicoId: string;
              servicoNome: string;
              profissionalId: string;
              profissionalNome: string;
            }[]
          >`
          SELECT s.id,e.id "eventoId",s.inicio,s.fim,s.versao,s."servicoId",v.nome "servicoNome",s."profissionalId",p.nome "profissionalNome" ${base}
          ${d.depois ? Prisma.sql`AND (s.inicio,s.id)<(SELECT inicio,id FROM "Sessao" WHERE id=${d.depois}::uuid)` : Prisma.empty}
          ORDER BY s.inicio DESC,s.id DESC LIMIT 21`;
          const { fusoHorario } = await tx.clinica.findUniqueOrThrow({
            where: { id: ator.clinicaId },
            select: { fusoHorario: true },
          });
          const politica = await tx.politicaFaturamentoClinica.findUnique({
            where: { clinicaId: ator.clinicaId },
            select: { clinicaId: true },
          });
          const pagina = linhas.slice(0, 20);
          return {
            fusoHorario,
            conferenciaObrigatoria: true as const,
            vinculoObrigatorio: politica !== null,
            itens: pagina.map((s) => ({
              ...s,
              inicio: s.inicio.toISOString(),
              fim: s.fim.toISOString(),
            })),
            proximo: linhas.length > 20 ? pagina.at(-1)!.id : null,
          };
        },
        { timeout: 20000 },
      );
    },
    conferir(ator: Solicitante, entrada: unknown) {
      return banco.$transaction(
        async (tx) => {
          await autorizarSessoesCobrancas(tx, ator);
          const c = await conferirEmissaoAvulsaNaTransacao(tx, ator, entrada);
          return {
            eventoId: c.eventoId,
            sessao: c.sessao,
            preco: { regraPrecoId: c.preco.regraPrecoId, valorCentavos: c.preco.valorCentavos },
            pagador: c.pagador,
            vencimento: c.vencimento,
            fusoHorario: c.fusoHorario,
            emissaoAutomaticaAutorizada: false as const,
          };
        },
        { timeout: 20000 },
      );
    },
  };
}

export type ListaSessoesCobrancas = Awaited<
  ReturnType<ReturnType<typeof criarConsultaSessoesCobrancas>["listar"]>
>;
export type ConferenciaSessaoCobranca = Awaited<
  ReturnType<ReturnType<typeof criarConsultaSessoesCobrancas>["conferir"]>
>;
