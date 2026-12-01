import { randomUUID } from "node:crypto";
import { z } from "zod";
import { Prisma, type PrismaClient } from "../../../shared/database/generated/prisma/client";
import { autorizar, type Solicitante } from "../../../shared/auth/policies/servidor";
import { predicadoSql } from "../../../shared/auth/policies/sql";
import { AcessoNegado } from "../../../shared/auth/policies/erros";
import { negarAcessoClinico } from "../../../shared/audit/eventos";
import { registrarEvento } from "../../../shared/audit/eventos";
import { cifrarPersistente } from "../../../shared/crypto/persistencia";
import type { ChaveiroClinico } from "../../../shared/crypto/campos";
import {
  comandoRegistroPsicologicoSchema,
  comandoNotaPrivadaSchema,
  validarConteudoPsicologia,
  ConflitoPsicologia,
  type RecursoPsicologia,
} from "../domain/psicologia/contratos";
type Tx = Prisma.TransactionClient;
type Linha = {
  id: string;
  clinicaId: string;
  pacienteId: string;
  prontuarioId: string;
  autorUsuarioId: string;
  autorProfissionalId: string;
  registroPsicologicoId: string | null;
  chaveCriacao: string;
  tipo: "registro" | "nota" | "adendo";
  estado: "rascunho" | "finalizado";
  adendoDeId: string | null;
  conteudoCifrado: Prisma.JsonValue;
  conteudoInicialCifrado: Prisma.JsonValue;
  versao: number;
  criadoEm: Date;
  atualizadoEm: Date;
  finalizadoEm: Date | null;
  autorNome: string;
};
const tabelas = {
  registroPsicologico: Prisma.raw('"RegistroPsicologico"'),
  notaPrivada: Prisma.raw('"NotaPrivada"'),
};
const campos = (recurso: RecursoPsicologia) =>
  Prisma.sql`r.id,r."clinicaId",r."pacienteId",r."prontuarioId",r."autorUsuarioId",r."autorProfissionalId",${recurso === "notaPrivada" ? Prisma.sql`r."registroPsicologicoId"` : Prisma.sql`NULL::uuid`} AS "registroPsicologicoId",r."chaveCriacao",r.tipo,r.estado,r."adendoDeId",r."conteudoCifrado",r."conteudoInicialCifrado",r.versao,r."criadoEm",r."atualizadoEm",r."finalizadoEm",(SELECT p.nome FROM "Profissional" p WHERE p.id=r."autorProfissionalId") AS "autorNome"`;
const contexto = (ator: Solicitante, recurso: RecursoPsicologia, id: string) => ({
  clinicaId: ator.clinicaId,
  recurso,
  registroId: id,
  campo: "conteudoCifrado" as const,
});
function meta(r: Linha) {
  return {
    id: r.id,
    prontuarioId: r.prontuarioId,
    registroPsicologicoId: r.registroPsicologicoId,
    tipo: r.tipo,
    estado: r.estado,
    versao: r.versao,
    adendoDeId: r.adendoDeId,
    autorNome: r.autorNome,
    criadoEm: r.criadoEm.toISOString(),
    atualizadoEm: r.atualizadoEm.toISOString(),
    finalizadoEm: r.finalizadoEm?.toISOString() ?? null,
  };
}
async function pacienteAtivo(
  tx: Tx,
  ator: Solicitante,
  pacienteId: string,
  recurso: RecursoPsicologia,
  acaoTentada: "ler" | "listar" | "criar" | "alterar" | "exportar",
  registroId?: string | null,
) {
  if (
    !(await tx.paciente.findFirst({
      where: { id: pacienteId, clinicaId: ator.clinicaId, situacao: "ativo" },
      select: { id: true },
    }))
  )
    await negarAcessoClinico({
      clinicaId: ator.clinicaId,
      atorId: ator.id,
      recurso,
      acaoTentada,
      registroId: registroId ?? null,
    });
}
async function carregar(
  tx: Tx,
  ator: Solicitante,
  recurso: RecursoPsicologia,
  id: string,
  acao: "ler" | "alterar",
  travar = false,
) {
  const escopo = await autorizar(tx, ator, recurso, acao),
    where = Prisma.sql`r.id=${id}::uuid AND ${predicadoSql(escopo, recurso, acao)}`;
  if (travar)
    await tx.$queryRaw(
      Prisma.sql`SELECT r.id FROM ${tabelas[recurso]} r WHERE ${where} FOR UPDATE`,
    );
  const rows = await tx.$queryRaw<Linha[]>(
    Prisma.sql`SELECT ${campos(recurso)} FROM ${tabelas[recurso]} r WHERE ${where}`,
  );
  if (!rows[0])
    await negarAcessoClinico({
      clinicaId: ator.clinicaId,
      atorId: ator.id,
      recurso,
      acaoTentada: acao,
      registroId: id,
    });
  if (acao === "alterar") await pacienteAtivo(tx, ator, rows[0].pacienteId, recurso, "alterar", rows[0].id);
  return { r: rows[0], escopo };
}
async function raiz(
  tx: Tx,
  ator: Solicitante,
  id: string,
  acao: "criar" | "listar",
  recurso: RecursoPsicologia,
) {
  const escopo = await autorizar(tx, ator, recurso, acao);
  const rows = await tx.$queryRaw<
    { id: string; pacienteId: string; autorUsuarioId: string; autorProfissionalId: string }[]
  >(
    Prisma.sql`SELECT r.id,r."pacienteId",r."autorUsuarioId",r."autorProfissionalId" FROM "Prontuario" r WHERE r.id=${id}::uuid AND r.especialidade='psicologia' AND ${predicadoSql(escopo, recurso, acao)}`,
  );
  if (!rows[0])
    await negarAcessoClinico({
      clinicaId: ator.clinicaId,
      atorId: ator.id,
      recurso,
      acaoTentada: acao,
      registroId: id,
    });
  if (acao === "criar") await pacienteAtivo(tx, ator, rows[0].pacienteId, recurso, "criar", rows[0].id);
  return { r: rows[0], escopo };
}
/** Recursos fixados pelo servidor; notas nunca participam da consulta da timeline ou do registro profissional. */
export function criarGestaoPsicologia(
  banco: Pick<PrismaClient, "$transaction">,
  obterChaves: () => ChaveiroClinico,
) {
  function gestor(recurso: RecursoPsicologia) {
    const privado = recurso === "notaPrivada",
      tipoPrincipal = privado ? "nota" : "registro";
    async function pai(tx: Tx, ator: Solicitante, id: string, acao: "criar" | "listar") {
      if (!privado) return raiz(tx, ator, id, acao, recurso);
      await autorizar(tx, ator, "notaPrivada", acao);
      const { r: prof } = await carregar(tx, ator, "registroPsicologico", id, "ler");
      if (prof.tipo !== "registro" || prof.estado !== "finalizado")
        throw new ConflitoPsicologia("PAI_NAO_FINALIZADO");
      const r = await raiz(tx, ator, prof.prontuarioId, acao, recurso);
      return { ...r, profissionalId: prof.id };
    }
    return {
      async executar(ator: Solicitante, dados: unknown) {
        const d = privado
          ? comandoNotaPrivadaSchema.parse(dados)
          : comandoRegistroPsicologicoSchema.parse(dados);
        return banco.$transaction(async (tx) => {
          if (d.acao === "criar" || d.acao === "adendo") {
            await autorizar(tx, ator, recurso, "criar");
            await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`${ator.clinicaId}:${ator.id}:${recurso}:${d.chavePedido}`},0))`;
            const original =
              d.acao === "adendo" ? await carregar(tx, ator, recurso, d.id, "alterar", true) : null;
            if (
              original &&
              (original.r.tipo !== tipoPrincipal || original.r.estado !== "finalizado")
            )
              throw new ConflitoPsicologia("FINALIZADO");
            const paiId =
              d.acao === "criar"
                ? "prontuarioId" in d
                  ? d.prontuarioId
                  : d.registroPsicologicoId
                : privado
                  ? original!.r.registroPsicologicoId!
                  : original!.r.prontuarioId;
            const { r: p, escopo } = await pai(tx, ator, paiId, "criar");
            // Serializa notas principais por registro, inclusive pedidos com chaves distintas.
            if (privado)
              await tx.$queryRaw`SELECT id FROM "RegistroPsicologico" WHERE id=${paiId}::uuid FOR UPDATE`;
            const tipo = d.acao === "criar" ? tipoPrincipal : "adendo",
              conteudo = validarConteudoPsicologia(recurso, tipo, d.conteudo);
            const existentes = await tx.$queryRaw<{ id: string }[]>(
              Prisma.sql`SELECT r.id FROM ${tabelas[recurso]} r WHERE r."clinicaId"=${ator.clinicaId}::uuid AND r."autorUsuarioId"=${ator.id}::uuid AND r."chaveCriacao"=${d.chavePedido}::uuid`,
            );
            if (existentes[0]) {
              const { r, escopo: leitura } = await carregar(
                tx,
                ator,
                recurso,
                existentes[0].id,
                "ler",
              );
              if (
                r.prontuarioId !== p.id ||
                r.tipo !== tipo ||
                r.adendoDeId !== (original?.r.id ?? null) ||
                (privado && r.registroPsicologicoId !== paiId)
              )
                throw new ConflitoPsicologia("PEDIDO_DIVERGENTE");
              if (
                obterChaves().abrir(r.conteudoInicialCifrado, contexto(ator, recurso, r.id)) !==
                JSON.stringify(conteudo)
              )
                throw new ConflitoPsicologia("PEDIDO_DIVERGENTE");
              await registrarEvento(tx, leitura, r.id, randomUUID());
              return { id: r.id, versao: r.versao, estado: r.estado, reutilizado: true };
            }
            if (
              privado &&
              tipo === "nota" &&
              (await tx.notaPrivada.findFirst({
                where: { registroPsicologicoId: paiId, tipo: "nota" },
                select: { id: true },
              }))
            )
              throw new ConflitoPsicologia("NOTA_EXISTENTE");
            const id = randomUUID(),
              cifra = await cifrarPersistente(
                tx,
                obterChaves(),
                JSON.stringify(conteudo),
                contexto(ator, recurso, id),
              );
            const data = {
              id,
              clinicaId: ator.clinicaId,
              pacienteId: p.pacienteId,
              prontuarioId: p.id,
              autorUsuarioId: ator.id,
              autorProfissionalId: escopo.profissionalId!,
              chaveCriacao: d.chavePedido,
              tipo,
              estado: tipo === "adendo" ? "finalizado" : "rascunho",
              adendoDeId: original?.r.id ?? null,
              conteudoCifrado: cifra,
              conteudoInicialCifrado: cifra,
            };
            const r = privado
              ? await tx.notaPrivada.create({ data: { ...data, registroPsicologicoId: paiId } })
              : await tx.registroPsicologico.create({ data });
            if (!privado)
              await tx.eventoProntuario.create({
                data: {
                  prontuarioId: p.id,
                  tipo: tipo === "adendo" ? "adendo" : "registro_psicologico",
                  registroId: id,
                },
              });
            await registrarEvento(tx, escopo, id, randomUUID());
            return { id: r.id, estado: r.estado, versao: r.versao, reutilizado: false };
          }
          const { r, escopo } = await carregar(tx, ator, recurso, d.id, "alterar", true);
          if (r.versao !== d.versao) throw new ConflitoPsicologia("VERSAO");
          if (r.estado !== "rascunho" || r.tipo !== tipoPrincipal)
            throw new ConflitoPsicologia("FINALIZADO");
          if (privado) await pai(tx, ator, r.registroPsicologicoId!, "criar");
          let data: {
            versao: { increment: number };
            estado?: string;
            conteudoCifrado?: Prisma.InputJsonValue;
          };
          if (d.acao === "editar") {
            const conteudo = validarConteudoPsicologia(recurso, r.tipo, d.conteudo);
            data = {
              versao: { increment: 1 },
              conteudoCifrado: await cifrarPersistente(
                tx,
                obterChaves(),
                JSON.stringify(conteudo),
                contexto(ator, recurso, r.id),
              ),
            };
          } else {
            validarConteudoPsicologia(
              recurso,
              r.tipo,
              JSON.parse(obterChaves().abrir(r.conteudoCifrado, contexto(ator, recurso, r.id))),
              true,
            );
            data = { estado: "finalizado", versao: { increment: 1 } };
          }
          const novo = privado
            ? await tx.notaPrivada.update({ where: { id: r.id, versao: d.versao }, data })
            : await tx.registroPsicologico.update({ where: { id: r.id, versao: d.versao }, data });
          if (!privado && d.acao === "finalizar")
            await tx.eventoProntuario.create({
              data: {
                prontuarioId: r.prontuarioId,
                tipo: "finalizacao_psicologica",
                registroId: r.id,
              },
            });
          await registrarEvento(tx, escopo, r.id, randomUUID());
          return { id: novo.id, estado: novo.estado, versao: novo.versao, reutilizado: false };
        });
      },
      async ler(ator: Solicitante, id: string) {
        z.uuid().parse(id);
        return banco.$transaction(async (tx) => {
          const { r, escopo } = await carregar(tx, ator, recurso, id, "ler");
          const conteudo = validarConteudoPsicologia(
            recurso,
            r.tipo,
            JSON.parse(obterChaves().abrir(r.conteudoCifrado, contexto(ator, recurso, r.id))),
          );
          await registrarEvento(tx, escopo, r.id, randomUUID());
          return { ...meta(r), conteudo };
        });
      },
      async listar(ator: Solicitante, dados: unknown) {
        const d = (
          privado
            ? z.strictObject({ registroPsicologicoId: z.uuid(), depois: z.uuid().optional() })
            : z.strictObject({ prontuarioId: z.uuid(), depois: z.uuid().optional() })
        ).parse(dados);
        return banco.$transaction(async (tx) => {
          const paiId = "prontuarioId" in d ? d.prontuarioId : d.registroPsicologicoId;
          const { r: p, escopo } = await pai(tx, ator, paiId, "listar");
          const filtro = Prisma.sql`${privado ? Prisma.sql`r."registroPsicologicoId"=${paiId}::uuid` : Prisma.sql`r."prontuarioId"=${p.id}::uuid`} AND ${predicadoSql(escopo, recurso, "listar")}`;
          let cursor = Prisma.empty;
          if (d.depois) {
            const rows = await tx.$queryRaw<{ id: string; criadoEm: Date }[]>(
              Prisma.sql`SELECT r.id,r."criadoEm" FROM ${tabelas[recurso]} r WHERE r.id=${d.depois}::uuid AND ${filtro}`,
            );
            if (!rows[0])
              await negarAcessoClinico({
                clinicaId: ator.clinicaId,
                atorId: ator.id,
                recurso,
                acaoTentada: "listar",
                registroId: d.depois,
              });
            cursor = Prisma.sql`AND(r."criadoEm",r.id)<(${rows[0].criadoEm},${rows[0].id}::uuid)`;
          }
          const rows = await tx.$queryRaw<Linha[]>(
            Prisma.sql`SELECT ${campos(recurso)} FROM ${tabelas[recurso]} r WHERE ${filtro} ${cursor} ORDER BY r."criadoEm" DESC,r.id DESC LIMIT 21`,
          );
          const pagina = rows.slice(0, 20),
            correlacao = randomUUID();
          // Lista vazia não inventa a existência de nota. Não lê, conta ou audita notas ao listar registros profissionais.
          for (const item of pagina) await registrarEvento(tx, escopo, item.id, correlacao);
          return { itens: pagina.map(meta), proximo: rows.length > 20 ? pagina.at(-1)!.id : null };
        });
      },
    };
  }
  return { registros: gestor("registroPsicologico"), notas: gestor("notaPrivada") };
}
export type RegistroPsicologiaLido = Awaited<
  ReturnType<ReturnType<typeof criarGestaoPsicologia>["registros"]["ler"]>
>;
export type ListaRegistrosPsicologia = Awaited<
  ReturnType<ReturnType<typeof criarGestaoPsicologia>["registros"]["listar"]>
>;
