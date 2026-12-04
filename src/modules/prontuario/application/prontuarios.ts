import { randomUUID } from "node:crypto";
import { Prisma, type PrismaClient } from "../../../shared/database/generated/prisma/client";
import { autorizar, type Solicitante } from "../../../shared/auth/policies/servidor";
import { AcessoNegado } from "../../../shared/auth/policies/erros";
import { negarAcessoClinico } from "../../../shared/audit/eventos";
import { predicadoSql, referenciaPacienteSql } from "../../../shared/auth/policies/sql";
import { filtroSujeitoAtual } from "../../../shared/auth/policies/filtros";
import { z } from "zod";
import { registrarEvento } from "../../../shared/audit/eventos";
import { abrirSchema, listarSchema, timelineSchema, recursoClinico } from "../domain/contratos";
type Raiz = {
  id: string;
  pacienteId: string;
  especialidade: "psicologia" | "fisioterapia";
  autorUsuarioId: string;
  autorProfissionalId: string;
  criadoEm: Date;
  autorNome: string;
};
type Linha = { id: string; tipo: string; registroId: string; criadoEm: Date };
const campos = Prisma.sql`r.id, r."pacienteId", r.especialidade, r."autorUsuarioId", r."autorProfissionalId", r."criadoEm", (SELECT f.nome FROM "Profissional" f WHERE f.id=r."autorProfissionalId") AS "autorNome"`;
const dto = (r: Raiz) => ({
  id: r.id,
  pacienteId: r.pacienteId,
  especialidade: r.especialidade,
  autorUsuarioId: r.autorUsuarioId,
  autorProfissionalId: r.autorProfissionalId,
  autorNome: r.autorNome,
  criadoEm: r.criadoEm.toISOString(),
});
async function pacientePermitido(
  tx: Prisma.TransactionClient,
  ator: Solicitante,
  pacienteId: string,
  especialidade: Raiz["especialidade"],
) {
  const escopo = await autorizar(tx, ator, recursoClinico(especialidade), "criar");
  const pacientes = await tx.$queryRaw<{ id: string }[]>(
    Prisma.sql`SELECT r.id FROM "Paciente" r WHERE r.id=${pacienteId}::uuid AND ${referenciaPacienteSql(escopo, pacienteId)}`,
  );
  if (!pacientes[0])
    await negarAcessoClinico({
      clinicaId: ator.clinicaId,
      atorId: ator.id,
      recurso: recursoClinico(especialidade),
      acaoTentada: "criar",
      registroId: pacienteId,
    });
  return escopo;
}
/** Único ponto de leitura de raízes/metadados clínicos; resposta só sai após commit da auditoria. */
export function criarGestaoProntuarios(banco: Pick<PrismaClient, "$transaction">) {
  return {
    async pacientes(ator: Solicitante, dados: unknown) {
      const d = z
        .strictObject({
          especialidade: z.enum(["psicologia", "fisioterapia"]),
          depois: z.uuid().optional(),
          pacienteId: z.uuid().optional(),
        })
        .parse(dados);
      return banco.$transaction(async (tx) => {
        const escopo = await autorizar(tx, ator, recursoClinico(d.especialidade), "listar");
        const agora = new Date();
        const where: Prisma.PacienteWhereInput = {
          clinicaId: ator.clinicaId,
          situacao: "ativo",
          ...(d.pacienteId ? { id: d.pacienteId } : {}),
          clinica: { is: { ativa: true, usuarios: { some: filtroSujeitoAtual(escopo) } } },
          vinculos: {
            some: {
              clinicaId: ator.clinicaId,
              profissionalId: escopo.profissionalId,
              ativo: true,
              finalidade: "assistencia",
              iniciaEm: { lte: agora },
              OR: [{ encerraEm: null }, { encerraEm: { gt: agora } }],
            },
          },
        };
        if (
          d.depois &&
          !(await tx.paciente.findFirst({
            where: { AND: [where, { id: d.depois }] },
            select: { id: true },
          }))
        )
          await negarAcessoClinico({
            clinicaId: ator.clinicaId,
            atorId: ator.id,
            recurso: recursoClinico(d.especialidade),
            acaoTentada: "listar",
            registroId: d.depois,
          });
        const linhas = await tx.paciente.findMany({
          where,
          orderBy: [{ nomeBusca: "asc" }, { id: "asc" }],
          take: 21,
          ...(d.depois ? { cursor: { id: d.depois }, skip: 1 } : {}),
          select: { id: true, nome: true, nomeSocial: true },
        });
        return {
          pacientes: linhas.slice(0, 20).map((p) => ({ id: p.id, nome: p.nomeSocial || p.nome })),
          proximo: linhas.length > 20 ? linhas[19].id : null,
        };
      });
    },
    async abrir(ator: Solicitante, dados: unknown) {
      const d = abrirSchema.parse(dados);
      return banco.$transaction(async (tx) => {
        const escopo = await pacientePermitido(tx, ator, d.pacienteId, d.especialidade);
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`${ator.clinicaId}:${d.pacienteId}:${d.especialidade}:${escopo.profissionalId}`},0))`;
        const leitura = await autorizar(tx, ator, recursoClinico(d.especialidade), "ler");
        const existentes = await tx.$queryRaw<Raiz[]>(
          Prisma.sql`SELECT ${campos} FROM "Prontuario" r WHERE r."pacienteId"=${d.pacienteId}::uuid AND r.especialidade=${d.especialidade}::"Especialidade" AND r."autorProfissionalId"=${escopo.profissionalId}::uuid AND ${predicadoSql(leitura, leitura.recurso, "ler")}`,
        );
        if (existentes[0]) {
          await registrarEvento(tx, leitura, existentes[0].id, randomUUID());
          return dto(existentes[0]);
        }
        await pacientePermitido(tx, ator, d.pacienteId, d.especialidade);
        const pacienteAtivo = await tx.paciente.findFirst({
          where: { id: d.pacienteId, clinicaId: ator.clinicaId, situacao: "ativo" },
          select: { id: true },
        });
        if (!pacienteAtivo)
          await negarAcessoClinico({
            clinicaId: ator.clinicaId,
            atorId: ator.id,
            recurso: recursoClinico(d.especialidade),
            acaoTentada: "criar",
            registroId: d.pacienteId,
          });
        const id = randomUUID();
        const r = await tx.prontuario.create({
          data: {
            id,
            clinicaId: ator.clinicaId,
            pacienteId: d.pacienteId,
            especialidade: d.especialidade,
            autorUsuarioId: ator.id,
            autorProfissionalId: escopo.profissionalId!,
          },
        });
        await tx.eventoProntuario.create({
          data: { prontuarioId: id, tipo: "abertura", registroId: id },
        });
        await registrarEvento(tx, escopo, id, randomUUID());
        const autor = await tx.profissional.findUniqueOrThrow({
          where: { id: escopo.profissionalId! },
          select: { nome: true },
        });
        return dto({ ...r, autorNome: autor.nome });
      });
    },
    async listar(ator: Solicitante, dados: unknown) {
      const d = listarSchema.parse(dados);
      return banco.$transaction(async (tx) => {
        await pacientePermitido(tx, ator, d.pacienteId, d.especialidade);
        const escopo = await autorizar(tx, ator, recursoClinico(d.especialidade), "listar");
        const filtro = Prisma.sql`r."pacienteId"=${d.pacienteId}::uuid AND r.especialidade=${d.especialidade}::"Especialidade" AND ${predicadoSql(escopo, escopo.recurso, "listar")}`;
        let cursor = Prisma.empty;
        if (d.depois) {
          const anteriores = await tx.$queryRaw<Raiz[]>(
            Prisma.sql`SELECT ${campos} FROM "Prontuario" r WHERE r.id=${d.depois}::uuid AND ${filtro}`,
          );
          if (!anteriores[0]) throw new AcessoNegado();
          cursor = Prisma.sql`AND (r."criadoEm",r.id)<(${anteriores[0].criadoEm},${anteriores[0].id}::uuid)`;
        }
        const todos = await tx.$queryRaw<Raiz[]>(
          Prisma.sql`SELECT ${campos} FROM "Prontuario" r WHERE ${filtro} ${cursor} ORDER BY r."criadoEm" DESC,r.id DESC LIMIT 21`,
        );
        const pagina = todos.slice(0, 20),
          correlacao = randomUUID();
        for (const r of pagina) await registrarEvento(tx, escopo, r.id, correlacao);
        return { itens: pagina.map(dto), proximo: todos.length > 20 ? pagina.at(-1)!.id : null };
      });
    },
    async timeline(ator: Solicitante, dados: unknown) {
      const d = timelineSchema.parse(dados);
      return banco.$transaction(async (tx) => {
        // Não selecionar metadados antes da autorização por especialidade. Sem sondagem por ID.
        let raiz: Raiz | undefined;
        let leitura: Awaited<ReturnType<typeof autorizar>> | undefined;
        for (const especialidade of ["psicologia", "fisioterapia"] as const) {
          try {
            const escopo = await autorizar(tx, ator, recursoClinico(especialidade), "ler");
            const rows = await tx.$queryRaw<Raiz[]>(
              Prisma.sql`SELECT ${campos} FROM "Prontuario" r WHERE r.id=${d.prontuarioId}::uuid AND r.especialidade=${especialidade}::"Especialidade" AND ${predicadoSql(escopo, escopo.recurso, "ler")}`,
            );
            if (rows[0]) {
              raiz = rows[0];
              leitura = escopo;
              break;
            }
          } catch (e) {
            if (!(e instanceof AcessoNegado)) throw e;
          }
        }
        if (!raiz || !leitura) throw new AcessoNegado();
        let cursor = Prisma.empty;
        if (d.depois) {
          const anterior = await tx.eventoProntuario.findFirst({
            where: { id: d.depois, prontuarioId: raiz.id },
            select: { id: true, criadoEm: true },
          });
          if (!anterior)
            return negarAcessoClinico({
              clinicaId: ator.clinicaId,
              atorId: ator.id,
              recurso: leitura.recurso as "notaPrivada" | "registroPsicologico" | "fisioterapia",
              acaoTentada: "ler",
              registroId: d.depois,
            });
          cursor = Prisma.sql`AND (e."criadoEm",e.id)<(${anterior.criadoEm},${anterior.id}::uuid)`;
        }
        const rows = await tx.$queryRaw<Linha[]>(
          Prisma.sql`SELECT e.id,e.tipo,e."registroId",e."criadoEm" FROM "EventoProntuario" e WHERE e."prontuarioId"=${raiz.id}::uuid ${cursor} ORDER BY e."criadoEm" DESC,e.id DESC LIMIT 21`,
        );
        const correlacao = randomUUID(),
          pagina = rows.slice(0, 20);
        await registrarEvento(tx, leitura, raiz.id, correlacao);
        for (const item of pagina)
          if (item.registroId !== raiz.id)
            await registrarEvento(tx, leitura, item.registroId, correlacao);
        return {
          prontuario: dto(raiz),
          itens: pagina.map((e) => ({ ...e, criadoEm: e.criadoEm.toISOString() })),
          proximo: rows.length > 20 ? pagina.at(-1)!.id : null,
        };
      });
    },
  };
}
export type ListaProntuarios = Awaited<
  ReturnType<ReturnType<typeof criarGestaoProntuarios>["listar"]>
>;
export type TimelineProntuario = Awaited<
  ReturnType<ReturnType<typeof criarGestaoProntuarios>["timeline"]>
>;
