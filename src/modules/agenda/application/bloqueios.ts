import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { Prisma, PrismaClient } from "../../../shared/database/generated/prisma/client";
import { autorizar, type Solicitante } from "../../../shared/auth/policies/servidor";
import { AcessoNegado } from "../../../shared/auth/policies/erros";
import { filtroLeituraPrisma, filtroAlteracaoPrisma } from "../../../shared/auth/policies/filtros";
import { criarBloqueioSchema, liberarBloqueioSchema } from "../domain/apoio";
import { ErroAgenda, periodoSchema } from "../domain/configuracao";
import { inicioDia, somarDias } from "../domain/calendario";
import { reservarRecursos, liberarRecursos } from "./reservas";
import { iniciarComando, concluirComando, eventoApoio, ausenteApoio } from "./apoio-comum";
import { traduzirErroReserva } from "../infrastructure/reservas-postgres";
export async function carregarBloqueio(
  tx: Prisma.TransactionClient,
  ator: Solicitante,
  id: string,
  travar = false,
) {
  z.uuid().parse(id);
  const escopo = await autorizar(tx, ator, "agenda", travar ? "alterar" : "ler");
  const restricao = travar
    ? filtroAlteracaoPrisma(escopo, "agenda")
    : filtroLeituraPrisma(escopo, "agenda");
  const where = {
    AND: [restricao, { tipo: "bloqueio", bloqueio: { is: { id, clinicaId: ator.clinicaId } } }],
  } as Prisma.OcupacaoAgendaWhereInput;
  let o = await tx.ocupacaoAgenda.findFirst({ where, include: { bloqueio: true } });
  if (!o?.bloqueio) throw ausenteApoio();
  if (travar) {
    await tx.$queryRaw`SELECT id FROM "OcupacaoAgenda" WHERE id=${o.id}::uuid FOR UPDATE`;
    o = await tx.ocupacaoAgenda.findFirst({ where, include: { bloqueio: true } });
    if (!o?.bloqueio) throw ausenteApoio();
  }
  return o;
}
export function criarGestaoBloqueios(banco: PrismaClient) {
  return {
    async criar(ator: Solicitante, entrada: unknown) {
      const d = criarBloqueioSchema.parse(entrada);
      try {
        return await banco.$transaction(async (tx) => {
          const escopo = await autorizar(tx, ator, "agenda", "criar");
          if (escopo.proprioProfissional && d.profissionalId !== escopo.profissionalId)
            throw new AcessoNegado();
          const c = await iniciarComando(tx, ator, d.chavePedido, { acao: "criar_bloqueio", ...d });
          if (c.anterior) return c.anterior;
          if (new Date(d.inicio) <= new Date())
            throw new ErroAgenda(
              400,
              "HORARIO_PASSADO",
              "Selecione um início futuro para o bloqueio.",
            );
          const id = randomUUID();
          const o = await reservarRecursos(tx, ator, {
            tipo: "bloqueio",
            referenciaId: id,
            profissionalId: d.profissionalId,
            salaId: d.salaId,
            inicio: d.inicio,
            fim: d.fim,
          });
          await tx.bloqueioAgenda.create({
            data: {
              id,
              clinicaId: ator.clinicaId,
              ocupacaoId: o.id,
              motivo: d.motivo,
              criadoPorId: ator.id,
            },
          });
          await eventoApoio(tx, ator, "bloqueio", id, 1, "criar", {
            depois: { ativo: true, motivo: d.motivo },
          });
          return concluirComando(tx, ator, d.chavePedido, c.pedidoHash, {
            id,
            versao: 1,
            sessaoId: null,
          });
        });
      } catch (e) {
        return traduzirErroReserva(e);
      }
    },
    async liberar(ator: Solicitante, entrada: unknown) {
      const d = liberarBloqueioSchema.parse(entrada);
      try {
        return await banco.$transaction(async (tx) => {
          // Ordem dos locks é comando -> registro em todas as mutações.
          await autorizar(tx, ator, "agenda", "alterar");
          const c = await iniciarComando(tx, ator, d.chavePedido, {
            acao: "liberar_bloqueio",
            ...d,
          });
          const o = await carregarBloqueio(tx, ator, d.id, true);
          if (c.anterior) return c.anterior;
          const r = await liberarRecursos(tx, ator, {
            id: o.id,
            versao: d.versao,
            motivo: d.motivo,
          });
          await eventoApoio(tx, ator, "bloqueio", d.id, r.versao, "liberar", {
            antes: { ativo: true },
            depois: { ativo: false },
            motivo: d.motivo,
          });
          return concluirComando(tx, ator, d.chavePedido, c.pedidoHash, {
            id: d.id,
            versao: r.versao,
            sessaoId: null,
          });
        });
      } catch (e) {
        return traduzirErroReserva(e);
      }
    },
    async listar(ator: Solicitante, entrada: unknown) {
      const d = z
        .strictObject({
          inicio: periodoSchema.shape.inicio,
          fim: periodoSchema.shape.fim,
          depois: z.uuid().optional(),
          profissionalId: z.uuid().optional(),
          salaId: z.uuid().optional(),
        })
        .parse(entrada);
      periodoSchema.parse({ inicio: d.inicio, fim: d.fim });
      return banco.$transaction(async (tx) => {
        const escopo = await autorizar(tx, ator, "agenda", "listar");
        if (
          escopo.proprioProfissional &&
          d.profissionalId &&
          d.profissionalId !== escopo.profissionalId
        )
          throw new AcessoNegado();
        const clinica = await tx.clinica.findUniqueOrThrow({
          where: { id: ator.clinicaId },
          select: { fusoHorario: true },
        });
        const where = filtroLeituraPrisma(escopo, "agenda", {
          tipo: "bloqueio",
          bloqueio: { isNot: null },
          inicio: { lt: inicioDia(somarDias(d.fim, 1), clinica.fusoHorario) },
          fim: { gt: inicioDia(d.inicio, clinica.fusoHorario) },
          ...(d.profissionalId ? { profissionalId: d.profissionalId } : {}),
          ...(d.salaId ? { salaId: d.salaId } : {}),
        }) as Prisma.OcupacaoAgendaWhereInput;
        let pagina: Prisma.OcupacaoAgendaWhereInput = {};
        if (d.depois) {
          const cursor = await tx.ocupacaoAgenda.findFirst({
            where: { AND: [where, { id: d.depois }] },
            select: { inicio: true, id: true },
          });
          if (!cursor)
            throw new ErroAgenda(409, "AGENDA_ALTERADA", "A lista mudou. Recarregue o período.");
          pagina = {
            OR: [
              { inicio: { gt: cursor.inicio } },
              { inicio: cursor.inicio, id: { gt: cursor.id } },
            ],
          };
        }
        const rows = await tx.ocupacaoAgenda.findMany({
          where: { AND: [where, pagina] },
          orderBy: [{ inicio: "asc" }, { id: "asc" }],
          take: 51,
          select: {
            id: true,
            inicio: true,
            fim: true,
            ativa: true,
            versao: true,
            profissional: { select: { nome: true } },
            sala: { select: { nome: true } },
            bloqueio: { select: { id: true, motivo: true } },
          },
        });
        return {
          fusoHorario: clinica.fusoHorario,
          depois: rows.length > 50 ? rows[49].id : null,
          itens: rows.slice(0, 50).map((o) => ({
            id: o.bloqueio!.id,
            inicio: o.inicio.toISOString(),
            fim: o.fim.toISOString(),
            ativo: o.ativa,
            versao: o.versao,
            profissionalNome: o.profissional?.nome ?? null,
            salaNome: o.sala?.nome ?? null,
            motivo: o.bloqueio!.motivo,
          })),
        };
      });
    },
    async profissionais(ator: Solicitante, depois?: string) {
      if (depois) z.uuid().parse(depois);
      return banco.$transaction(async (tx) => {
        const escopo = await autorizar(tx, ator, "agenda", "criar");
        const itens = await tx.profissional.findMany({
          where: {
            clinicaId: ator.clinicaId,
            ativo: true,
            ...(depois ? { id: { gt: depois } } : {}),
            ...(escopo.proprioProfissional ? { id: escopo.profissionalId! } : {}),
          },
          orderBy: { id: "asc" },
          take: 21,
          select: { id: true, nome: true },
        });
        return { itens: itens.slice(0, 20), depois: itens.length > 20 ? itens[19].id : null };
      });
    },
  };
}
export type ListaBloqueios = Awaited<ReturnType<ReturnType<typeof criarGestaoBloqueios>["listar"]>>;
