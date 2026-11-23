import type { Prisma, PrismaClient } from "../../../shared/database/generated/prisma/client";
import { autorizar, type Solicitante } from "../../../shared/auth/policies/servidor";
import { AcessoNegado } from "../../../shared/auth/policies/erros";
import { filtroLeituraPrisma, filtroAlteracaoPrisma } from "../../../shared/auth/policies/filtros";
import { ErroAgenda } from "../domain/configuracao";
import { pedidoReservaSchema, liberacaoReservaSchema } from "../domain/reservas";
import {
  bloquearConfiguracaoReserva,
  inserirConjuntoReservas,
  traduzirErroReserva,
} from "../infrastructure/reservas-postgres";
const ausente = () =>
  new ErroAgenda(
    404,
    "RECURSO_INDISPONIVEL",
    "Recurso não encontrado ou indisponível para a operação.",
  );
/** Entrada interna: compor na transação da sessão/bloqueio. Exceção deve abortar a transação inteira. */
export async function reservarRecursos(
  tx: Prisma.TransactionClient,
  ator: Solicitante,
  entrada: unknown,
) {
  const escopo = await autorizar(tx, ator, "agenda", "criar");
  const d = pedidoReservaSchema.parse(entrada);
  if (escopo.proprioProfissional && d.profissionalId !== escopo.profissionalId)
    throw new AcessoNegado();
  await bloquearConfiguracaoReserva(tx, ator.clinicaId);
  if (
    d.profissionalId &&
    !(await tx.profissional.findFirst({
      where: { id: d.profissionalId, clinicaId: ator.clinicaId, ativo: true },
      select: { id: true },
    }))
  )
    throw ausente();
  if (
    d.salaId &&
    !(await tx.sala.findFirst({
      where: { id: d.salaId, clinicaId: ator.clinicaId, ativa: true },
      select: { id: true },
    }))
  )
    throw ausente();
  if (d.tipo === "sessao") {
    const leitura = await autorizar(tx, ator, "pacienteAdministrativo", "ler");
    if (
      !(await tx.paciente.findFirst({
        where: filtroLeituraPrisma(leitura, "pacienteAdministrativo", {
          id: d.pacienteId,
          situacao: "ativo",
        }) as Prisma.PacienteWhereInput,
        select: { id: true },
      }))
    )
      throw ausente();
  }
  const o = await inserirConjuntoReservas(tx, ator.clinicaId, ator.id, d);
  await tx.eventoReservaAgenda.create({
    data: { clinicaId: ator.clinicaId, ocupacaoId: o.id, atorId: ator.id, acao: "reservar" },
  });
  return o;
}
/** Libera o conjunto pela FK em cascata, sem apagar a ocupação nem os recursos históricos. */
export async function liberarRecursos(
  tx: Prisma.TransactionClient,
  ator: Solicitante,
  entrada: unknown,
) {
  const escopo = await autorizar(tx, ator, "agenda", "alterar"),
    d = liberacaoReservaSchema.parse(entrada);
  const where = filtroAlteracaoPrisma(escopo, "agenda", {
    id: d.id,
  }) as Prisma.OcupacaoAgendaWhereInput;
  const o = await tx.ocupacaoAgenda.findFirst({
    where,
    select: { id: true, versao: true, ativa: true },
  });
  if (!o) throw ausente();
  if (!o.ativa || o.versao !== d.versao)
    throw new ErroAgenda(
      409,
      "VERSAO_DESATUALIZADA",
      "A ocupação mudou ou já foi liberada. Recarregue a agenda.",
    );
  const n = await tx.ocupacaoAgenda.updateMany({
    where: { AND: [where, { versao: d.versao, ativa: true }] },
    data: {
      ativa: false,
      versao: { increment: 1 },
      liberadaEm: new Date(),
      liberadaPorId: ator.id,
      motivoLiberacao: d.motivo,
    },
  });
  if (n.count !== 1)
    throw new ErroAgenda(409, "VERSAO_DESATUALIZADA", "A ocupação mudou. Recarregue a agenda.");
  await tx.eventoReservaAgenda.create({
    data: { clinicaId: ator.clinicaId, ocupacaoId: o.id, atorId: ator.id, acao: "liberar" },
  });
  return { id: o.id, versao: d.versao + 1 };
}
/** Fronteira opcional para uso isolado; a T-3.3 usará as funções acima dentro da sua própria transação. */
export function criarGestaoReservas(banco: PrismaClient) {
  return {
    async reservar(ator: Solicitante, entrada: unknown) {
      try {
        return await banco.$transaction((tx) => reservarRecursos(tx, ator, entrada));
      } catch (e) {
        return traduzirErroReserva(e);
      }
    },
    async liberar(ator: Solicitante, entrada: unknown) {
      try {
        return await banco.$transaction((tx) => liberarRecursos(tx, ator, entrada));
      } catch (e) {
        return traduzirErroReserva(e);
      }
    },
  };
}
