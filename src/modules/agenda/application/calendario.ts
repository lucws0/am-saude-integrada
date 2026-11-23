import type { Prisma, PrismaClient } from "../../../shared/database/generated/prisma/client";
import { autorizar, type Solicitante } from "../../../shared/auth/policies/servidor";
import { AcessoNegado } from "../../../shared/auth/policies/erros";
import { filtroLeituraPrisma } from "../../../shared/auth/policies/filtros";
import {
  consultaCalendarioSchema,
  intervaloCalendario,
  type Calendario,
} from "../domain/calendario";
import { ErroAgenda } from "../domain/configuracao";
export function criarConsultaCalendario(banco: PrismaClient) {
  return {
    async listar(ator: Solicitante, entrada: unknown): Promise<Calendario> {
      const d = consultaCalendarioSchema.parse(entrada);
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
        const intervalo = intervaloCalendario(d.data, d.visao, clinica.fusoHorario);
        const where = filtroLeituraPrisma(escopo, "agenda", {
          inicio: { lt: intervalo.fim },
          fim: { gt: intervalo.inicio },
          ...(d.profissionalId ? { profissionalId: d.profissionalId } : {}),
          ...(d.salaId ? { salaId: d.salaId } : {}),
          ...(d.modalidade ? { modalidade: d.modalidade } : {}),
          ...(d.status ? { status: d.status } : {}),
        }) as Prisma.SessaoWhereInput;
        let pagina: Prisma.SessaoWhereInput = {};
        if (d.depois) {
          const cursor = await tx.sessao.findFirst({
            where: { AND: [where, { id: d.depois }] },
            select: { id: true, inicio: true },
          });
          if (!cursor)
            throw new ErroAgenda(
              409,
              "AGENDA_ALTERADA",
              "A agenda mudou. Atualize o período antes de continuar.",
            );
          pagina = {
            OR: [
              { inicio: { gt: cursor.inicio } },
              { inicio: cursor.inicio, id: { gt: cursor.id } },
            ],
          };
        }
        const registros = await tx.sessao.findMany({
          where: { AND: [where, pagina] },
          orderBy: [{ inicio: "asc" }, { id: "asc" }],
          take: 101,
          select: {
            id: true,
            pacienteId: true,
            profissionalId: true,
            salaId: true,
            inicio: true,
            fim: true,
            modalidade: true,
            status: true,
            snapshot: true,
            profissional: { select: { nome: true } },
            sala: { select: { nome: true } },
          },
        });
        const leitura = await autorizar(tx, ator, "pacienteAdministrativo", "listar");
        const pacientes = await tx.paciente.findMany({
          where: filtroLeituraPrisma(leitura, "pacienteAdministrativo", {
            id: { in: registros.slice(0, 100).map((s) => s.pacienteId) },
          }) as Prisma.PacienteWhereInput,
          select: { id: true, nome: true, nomeSocial: true },
        });
        const nomes = new Map(pacientes.map((p) => [p.id, p.nomeSocial || p.nome]));
        const bloqueios = await tx.ocupacaoAgenda.findMany({
          where: filtroLeituraPrisma(escopo, "agenda", {
            tipo: "bloqueio",
            ativa: true,
            bloqueio: { isNot: null },
            inicio: { lt: intervalo.fim },
            fim: { gt: intervalo.inicio },
            ...(d.profissionalId ? { profissionalId: d.profissionalId } : {}),
            ...(d.salaId ? { salaId: d.salaId } : {}),
          }) as Prisma.OcupacaoAgendaWhereInput,
          orderBy: [{ inicio: "asc" }, { id: "asc" }],
          take: 101,
          select: {
            inicio: true,
            fim: true,
            bloqueio: { select: { id: true, motivo: true } },
            profissional: { select: { nome: true } },
            sala: { select: { nome: true } },
          },
        });
        return {
          bloqueios: bloqueios.slice(0, 100).map((b) => ({
            id: b.bloqueio!.id,
            inicio: b.inicio.toISOString(),
            fim: b.fim.toISOString(),
            motivo: b.bloqueio!.motivo,
            profissionalNome: b.profissional?.nome ?? null,
            salaNome: b.sala?.nome ?? null,
          })),
          maisBloqueios: bloqueios.length > 100,
          dias: intervalo.dias,
          inicio: intervalo.inicio.toISOString(),
          fim: intervalo.fim.toISOString(),
          fusoHorario: clinica.fusoHorario,
          depois: registros.length > 100 ? registros[99].id : null,
          itens: registros.slice(0, 100).map((s) => {
            const snapshot = s.snapshot as Record<string, unknown>;
            const nome = (v: unknown, fallback: string) =>
              typeof v === "string" && v.length <= 200 ? v : fallback;
            return {
              id: s.id,
              pacienteId: s.pacienteId,
              pacienteNome: nomes.get(s.pacienteId) ?? null,
              profissionalId: s.profissionalId,
              profissionalNome: nome(snapshot.profissionalNome, s.profissional.nome),
              salaId: s.salaId,
              salaNome: s.sala ? nome(snapshot.salaNome, s.sala.nome) : null,
              servicoNome: nome(snapshot.servicoNome, "Serviço"),
              inicio: s.inicio.toISOString(),
              fim: s.fim.toISOString(),
              modalidade: s.modalidade,
              status: s.status,
            };
          }),
        };
      });
    },
  };
}
