import { z } from "zod";
import { Prisma, type PrismaClient } from "../../../shared/database/generated/prisma/client";
import {
  autorizar,
  carregarSujeito,
  type Solicitante,
} from "../../../shared/auth/policies/servidor";
import { AcessoNegado } from "../../../shared/auth/policies/erros";
import { travarRazao } from "./recebiveis";
import { saldoUnidadesPacote } from "./creditos-pacotes";
export type SessoesPacote = {
  itens: { id: string; inicio: string; fim: string; status: string }[];
  proximo: string | null;
  motivo: string | null;
};
export function criarConsultaPacotes(banco: PrismaClient) {
  return {
    async listar(ator: Solicitante, entrada: unknown) {
      const d = z
        .strictObject({ pacienteId: z.uuid().optional(), depois: z.uuid().optional() })
        .parse(entrada);
      return banco.$transaction(async (tx) => {
        await autorizar(tx, ator, "financeiro", "listar");
        const cursor = d.depois
          ? await tx.pacote.findFirst({
              where: {
                id: d.depois,
                clinicaId: ator.clinicaId,
                ...(d.pacienteId ? { pacienteId: d.pacienteId } : {}),
              },
              select: { criadoEm: true, id: true },
            })
          : null;
        if (d.depois && !cursor) throw new AcessoNegado();
        const linhas = await tx.pacote.findMany({
          where: {
            clinicaId: ator.clinicaId,
            ...(d.pacienteId ? { pacienteId: d.pacienteId } : {}),
            ...(cursor
              ? {
                  OR: [
                    { criadoEm: { lt: cursor.criadoEm } },
                    { criadoEm: cursor.criadoEm, id: { lt: cursor.id } },
                  ],
                }
              : {}),
          },
          orderBy: [{ criadoEm: "desc" }, { id: "desc" }],
          take: 21,
        });
        const pagina = linhas.slice(0, 20);
        const pacientes = await tx.paciente.findMany({
          where: { clinicaId: ator.clinicaId, id: { in: pagina.map((p) => p.pacienteId) } },
          select: { id: true, nome: true },
        });
        const servicos = await tx.servico.findMany({
          where: { clinicaId: ator.clinicaId, id: { in: pagina.map((p) => p.servicoId) } },
          select: { id: true, nome: true },
        });
        const profissionais = await tx.profissional.findMany({
          where: { clinicaId: ator.clinicaId, id: { in: pagina.map((p) => p.profissionalId) } },
          select: { id: true, nome: true },
        });
        return {
          itens: pagina.map((p) => ({
            id: p.id,
            pacienteId: p.pacienteId,
            pacienteNome: pacientes.find((v) => v.id === p.pacienteId)?.nome ?? "Paciente",
            servicoNome: servicos.find((v) => v.id === p.servicoId)?.nome ?? "Serviço",
            profissionalNome:
              profissionais.find((v) => v.id === p.profissionalId)?.nome ?? "Profissional",
            quantidade: p.quantidade,
            iniciaEm: p.iniciaEm.toISOString().slice(0, 10),
            validadeAte: p.validadeAte?.toISOString().slice(0, 10) ?? null,
            criadoEm: p.criadoEm.toISOString(),
          })),
          proximo: linhas.length > 20 ? pagina.at(-1)!.id : null,
        };
      });
    },
    async sessoes(ator: Solicitante, entrada: unknown): Promise<SessoesPacote> {
      const d = z
        .strictObject({
          pacoteId: z.uuid(),
          categoria: z.enum(["disponiveis", "reservadas"]),
          depois: z.uuid().optional(),
        })
        .parse(entrada);
      return banco.$transaction(async (tx) => {
        await autorizar(tx, ator, "financeiro", "listar");
        await travarRazao(tx, ator.clinicaId);
        await autorizar(tx, ator, "financeiro", "listar");
        const p = await tx.pacote.findFirst({
          where: { id: d.pacoteId, clinicaId: ator.clinicaId },
        });
        if (!p) throw new AcessoNegado();
        const base = Prisma.sql`FROM "Sessao" s JOIN "Pacote" p ON p.id=${p.id}::uuid JOIN "Clinica" c ON c.id=p."clinicaId"
          WHERE p."clinicaId"=${ator.clinicaId}::uuid AND s."clinicaId"=p."clinicaId" AND s."pacienteId"=p."pacienteId" AND s."servicoId"=p."servicoId" AND s."profissionalId"=p."profissionalId"`;
        const contextoCursor =
          d.categoria === "disponiveis"
            ? Prisma.sql`AND (s.inicio AT TIME ZONE c."fusoHorario")::date>=p."iniciaEm" AND (p."validadeAte" IS NULL OR (s.inicio AT TIME ZONE c."fusoHorario")::date<=p."validadeAte")`
            : Prisma.sql`AND EXISTS(SELECT 1 FROM "MovimentoPacote" m WHERE m."pacoteId"=p.id AND m."sessaoId"=s.id AND m.tipo='reserva')`;
        const cursor = d.depois
          ? (
              await tx.$queryRaw<
                { id: string; instante: string }[]
              >`SELECT s.id,s.inicio::text instante ${base} AND s.id=${d.depois}::uuid ${contextoCursor}`
            )[0]
          : null;
        if (d.depois && !cursor) throw new AcessoNegado();
        const saldo = await saldoUnidadesPacote(tx, p);
        if (d.categoria === "disponiveis" && (saldo.estado !== "ativo" || saldo.livres < 1))
          return {
            itens: [],
            proximo: null,
            motivo: ["cancelado", "encerrado"].includes(saldo.estado)
              ? "O crédito está encerrado e não aceita novas reservas."
              : saldo.estado !== "ativo"
                ? "Ative o crédito de um pacote quitado antes de reservar sessões."
                : "Não há unidade livre para uma nova reserva.",
          };
        const filtro =
          d.categoria === "disponiveis"
            ? Prisma.sql`
          AND s.status IN ('agendado','confirmado')
          AND (s.inicio AT TIME ZONE c."fusoHorario")::date>=p."iniciaEm"
          AND (p."validadeAte" IS NULL OR (s.inicio AT TIME ZONE c."fusoHorario")::date<=p."validadeAte")
          AND NOT EXISTS(SELECT 1 FROM (SELECT DISTINCT ON (m."pacoteId") m.tipo FROM "MovimentoPacote" m WHERE m."sessaoId"=s.id ORDER BY m."pacoteId",m.sequencia DESC) cobertura WHERE cobertura.tipo IN ('reserva','consumo'))
        `
            : Prisma.sql`AND EXISTS(SELECT 1 FROM "MovimentoPacote" m WHERE m."pacoteId"=p.id AND m."sessaoId"=s.id AND m.tipo='reserva' AND NOT EXISTS(SELECT 1 FROM "MovimentoPacote" posterior WHERE posterior."pacoteId"=p.id AND posterior."sessaoId"=s.id AND posterior.sequencia>m.sequencia))`;
        const limite = cursor
          ? Prisma.sql`AND (s.inicio,s.id)>(${cursor.instante}::timestamptz,${cursor.id}::uuid)`
          : Prisma.empty;
        const linhas = await tx.$queryRaw<
          { id: string; inicio: Date; fim: Date; status: string }[]
        >`SELECT s.id,s.inicio,s.fim,s.status ${base} ${filtro} ${limite} ORDER BY s.inicio,s.id LIMIT 21`;
        const pagina = linhas.slice(0, 20);
        return {
          itens: pagina.map((s) => ({
            id: s.id,
            inicio: s.inicio.toISOString(),
            fim: s.fim.toISOString(),
            status: s.status,
          })),
          proximo: linhas.length > 20 ? pagina.at(-1)!.id : null,
          motivo: null,
        };
      });
    },
    /** Contexto administrativo mínimo; aprovação e correção revalidam o estado. */
    async ajustes(ator: Solicitante, entrada: unknown) {
      const d = z.strictObject({ pacoteId: z.uuid(), depois: z.uuid().optional() }).parse(entrada);
      return banco.$transaction(async (tx) => {
        await autorizar(tx, ator, "financeiro", "alterar");
        await travarRazao(tx, ator.clinicaId);
        await autorizar(tx, ator, "financeiro", "alterar");
        if (!(await carregarSujeito(tx, ator)).perfis.includes("admin")) throw new AcessoNegado();
        if (
          !(await tx.pacote.findFirst({
            where: { id: d.pacoteId, clinicaId: ator.clinicaId },
            select: { id: true },
          }))
        )
          throw new AcessoNegado();
        const cursor = d.depois
          ? await tx.movimentoPacote.findFirst({
              where: {
                id: d.depois,
                pacoteId: d.pacoteId,
                clinicaId: ator.clinicaId,
                tipo: "consumo",
              },
              select: { sequencia: true },
            })
          : null;
        if (d.depois && !cursor) throw new AcessoNegado();
        const limite = cursor ? Prisma.sql`AND m.sequencia>${cursor.sequencia}` : Prisma.empty;
        const linhas = await tx.$queryRaw<
          {
            consumoId: string;
            sessaoId: string;
            inicio: Date;
            fim: Date;
            versaoSessao: number;
            status: string;
            atual: boolean;
            aprovacaoId: string | null;
            destino: string | null;
          }[]
        >`SELECT m.id AS "consumoId",s.id AS "sessaoId",s.inicio,s.fim,s.versao AS "versaoSessao",s.status,
          NOT EXISTS(SELECT 1 FROM "MovimentoPacote" n WHERE n."pacoteId"=m."pacoteId" AND n."sessaoId"=m."sessaoId" AND n.sequencia>m.sequencia) AS atual,
          a.id AS "aprovacaoId",a.destino
          FROM "MovimentoPacote" m JOIN "Sessao" s ON s.id=m."sessaoId" AND s."clinicaId"=m."clinicaId"
          LEFT JOIN "AjustePacote" a ON a."consumoId"=m.id AND a."clinicaId"=m."clinicaId"
          WHERE m."pacoteId"=${d.pacoteId}::uuid AND m."clinicaId"=${ator.clinicaId}::uuid AND m.tipo='consumo'
          ${limite} ORDER BY m.sequencia LIMIT 21`;
        const pagina = linhas.slice(0, 20);
        return {
          itens: pagina.map(({ atual, ...s }) => ({
            ...s,
            inicio: s.inicio.toISOString(),
            fim: s.fim.toISOString(),
            podeAprovar: atual && s.status === "compareceu" && !s.aprovacaoId,
          })),
          proximo: linhas.length > 20 ? pagina.at(-1)!.consumoId : null,
        };
      });
    },
    async movimentos(ator: Solicitante, entrada: unknown) {
      const d = z.strictObject({ pacoteId: z.uuid(), depois: z.uuid().optional() }).parse(entrada);
      return banco.$transaction(async (tx) => {
        await autorizar(tx, ator, "financeiro", "ler");
        if (
          !(await tx.pacote.findFirst({
            where: { id: d.pacoteId, clinicaId: ator.clinicaId },
            select: { id: true },
          }))
        )
          throw new AcessoNegado();
        const cursor = d.depois
          ? await tx.movimentoPacote.findFirst({
              where: { id: d.depois, pacoteId: d.pacoteId, clinicaId: ator.clinicaId },
              select: { sequencia: true },
            })
          : null;
        if (d.depois && !cursor) throw new AcessoNegado();
        const linhas = await tx.movimentoPacote.findMany({
          where: {
            pacoteId: d.pacoteId,
            clinicaId: ator.clinicaId,
            ...(cursor ? { sequencia: { gt: cursor.sequencia } } : {}),
          },
          orderBy: { sequencia: "asc" },
          take: 21,
          select: {
            id: true,
            tipo: true,
            sequencia: true,
            sessaoId: true,
            ajusteId: true,
            criadoEm: true,
          },
        });
        const pagina = linhas.slice(0, 20);
        return {
          itens: pagina.map((m) => ({ ...m, criadoEm: m.criadoEm.toISOString() })),
          proximo: linhas.length > 20 ? pagina.at(-1)!.id : null,
        };
      });
    },
  };
}
