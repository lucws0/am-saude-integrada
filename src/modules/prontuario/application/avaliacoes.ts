import { randomUUID } from "node:crypto";
import { z } from "zod";
import {
  Prisma,
  type PrismaClient,
  type RegistroFisioterapia,
} from "../../../shared/database/generated/prisma/client";
import { autorizar, type Solicitante } from "../../../shared/auth/policies/servidor";
import { predicadoSql } from "../../../shared/auth/policies/sql";
import { AcessoNegado } from "../../../shared/auth/policies/erros";
import { negarAcessoClinico } from "../../../shared/audit/eventos";
import { registrarEvento } from "../../../shared/audit/eventos";
import { cifrarPersistente } from "../../../shared/crypto/persistencia";
import type { ChaveiroClinico } from "../../../shared/crypto/campos";
import {
  validarConteudoFisio,
  type TipoRegistroFisio,
} from "../domain/fisioterapia/acompanhamento";
import { comandoAvaliacaoSchema, ConflitoAvaliacao } from "../domain/fisioterapia/comandos";
type Tx = Prisma.TransactionClient;
type Linha = RegistroFisioterapia & { autorNome: string; sessaoInicio: Date | null };
const colunas = Prisma.sql`r.id,r."sessaoId",(SELECT s.inicio FROM "Sessao" s WHERE s.id=r."sessaoId") AS "sessaoInicio",r."clinicaId",r."pacienteId",r."prontuarioId",r."autorUsuarioId",r."autorProfissionalId",r."chaveCriacao",r.tipo,r.estado,r."adendoDeId",r."conteudoCifrado",r."conteudoInicialCifrado",r.versao,r."criadoEm",r."atualizadoEm",r."finalizadoEm",(SELECT f.nome FROM "Profissional" f WHERE f.id=r."autorProfissionalId") AS "autorNome"`;
const contexto = (clinicaId: string, registroId: string) => ({
  clinicaId,
  registroId,
  recurso: "fisioterapia" as const,
  campo: "conteudoCifrado" as const,
});
function meta(r: Linha, ator: Solicitante) {
  return {
    id: r.id,
    prontuarioId: r.prontuarioId,
    tipo: r.tipo as TipoRegistroFisio,
    sessaoId: r.sessaoId,
    sessaoInicio: r.sessaoInicio?.toISOString() ?? null,
    estado: r.estado as "rascunho" | "finalizado",
    versao: r.versao,
    adendoDeId: r.adendoDeId,
    autorNome: r.autorNome,
    proprio: r.autorUsuarioId === ator.id,
    criadoEm: r.criadoEm.toISOString(),
    atualizadoEm: r.atualizadoEm.toISOString(),
    finalizadoEm: r.finalizadoEm?.toISOString() ?? null,
  };
}
async function raiz(tx: Tx, ator: Solicitante, id: string, acao: "criar" | "listar") {
  const escopo = await autorizar(tx, ator, "fisioterapia", acao);
  const rows = await tx.$queryRaw<
    { id: string; pacienteId: string; autorUsuarioId: string; autorProfissionalId: string }[]
  >(
    Prisma.sql`SELECT r.id,r."pacienteId",r."autorUsuarioId",r."autorProfissionalId" FROM "Prontuario" r WHERE r.id=${id}::uuid AND r.especialidade='fisioterapia' AND ${predicadoSql(escopo, "fisioterapia", acao)}`,
  );
  if (!rows[0])
    await negarAcessoClinico({
      clinicaId: ator.clinicaId,
      atorId: ator.id,
      recurso: "fisioterapia",
      acaoTentada: acao,
      registroId: id,
    });
  if (
    acao === "criar" &&
    !(await tx.paciente.findFirst({
      where: { id: rows[0].pacienteId, clinicaId: ator.clinicaId, situacao: "ativo" },
      select: { id: true },
    }))
  )
    await negarAcessoClinico({
      clinicaId: ator.clinicaId,
      atorId: ator.id,
      recurso: "fisioterapia",
      acaoTentada: "criar",
      registroId: rows[0].id,
    });
  return { r: rows[0], escopo };
}
async function carregar(
  tx: Tx,
  ator: Solicitante,
  id: string,
  acao: "ler" | "alterar",
  travar = false,
) {
  const escopo = await autorizar(tx, ator, "fisioterapia", acao);
  const where = Prisma.sql`r.id=${id}::uuid AND ${predicadoSql(escopo, "fisioterapia", acao)}`;
  if (travar)
    await tx.$queryRaw(
      Prisma.sql`SELECT r.id FROM "RegistroFisioterapia" r WHERE ${where} FOR UPDATE`,
    );
  // A nova consulta revalida o vínculo e a identidade após esperar pelo lock.
  const rows = await tx.$queryRaw<Linha[]>(
    Prisma.sql`SELECT ${colunas} FROM "RegistroFisioterapia" r WHERE ${where}`,
  );
  if (!rows[0])
    await negarAcessoClinico({
      clinicaId: ator.clinicaId,
      atorId: ator.id,
      recurso: "fisioterapia",
      acaoTentada: acao,
      registroId: id,
    });
  if (
    acao === "alterar" &&
    !(await tx.paciente.findFirst({
      where: { id: rows[0].pacienteId, clinicaId: ator.clinicaId, situacao: "ativo" },
      select: { id: true },
    }))
  )
    await negarAcessoClinico({
      clinicaId: ator.clinicaId,
      atorId: ator.id,
      recurso: "fisioterapia",
      acaoTentada: "alterar",
      registroId: rows[0].id,
    });
  return { r: rows[0], escopo };
}
async function validarSessao(
  tx: Tx,
  ator: Solicitante,
  sessaoId: string,
  pacienteId: string,
  profissionalId: string,
  contexto?: { acaoTentada?: "criar" | "alterar"; registroId?: string | null },
) {
  const rows = await tx.$queryRaw<{ id: string }[]>(
    Prisma.sql`SELECT s.id FROM "Sessao" s WHERE s.id=${sessaoId}::uuid AND s."clinicaId"=${ator.clinicaId}::uuid AND s."pacienteId"=${pacienteId}::uuid AND s."profissionalId"=${profissionalId}::uuid AND s.snapshot->>'especialidade'='fisioterapia' AND s.status='compareceu' AND s.inicio<=${new Date()} FOR UPDATE OF s`,
  );
  if (!rows[0])
    await negarAcessoClinico({
      clinicaId: ator.clinicaId,
      atorId: ator.id,
      recurso: "fisioterapia",
      acaoTentada: contexto?.acaoTentada ?? "criar",
      registroId: contexto?.registroId ?? null,
    });
}
export function criarGestaoAvaliacoes(
  banco: Pick<PrismaClient, "$transaction">,
  obterChaves: () => ChaveiroClinico,
) {
  return {
    async executar(ator: Solicitante, dados: unknown) {
      const d = comandoAvaliacaoSchema.parse(dados);
      return banco.$transaction(async (tx) => {
        if (d.acao === "criar" || d.acao === "adendo") {
          await autorizar(tx, ator, "fisioterapia", "criar");
          await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`${ator.clinicaId}:${ator.id}:${d.chavePedido}`},0))`;
          const pai =
            d.acao === "adendo" ? await carregar(tx, ator, d.registroId, "alterar", true) : null;
          if (pai && (pai.r.tipo === "adendo" || pai.r.estado !== "finalizado"))
            throw new ConflitoAvaliacao("ADENDO_INVALIDO");
          const { r: prontuario, escopo } = await raiz(
            tx,
            ator,
            d.acao === "criar" ? d.prontuarioId : pai!.r.prontuarioId,
            "criar",
          );
          const anterior = await tx.registroFisioterapia.findFirst({
            where: {
              clinicaId: ator.clinicaId,
              autorUsuarioId: ator.id,
              chaveCriacao: d.chavePedido,
            },
            select: { id: true },
          });
          const tipo = d.acao === "criar" ? d.tipo : "adendo";
          const conteudo = validarConteudoFisio(tipo, d.conteudo);
          const sessaoId = d.acao === "criar" ? (d.sessaoId ?? null) : null;
          if (sessaoId)
            await validarSessao(tx, ator, sessaoId, prontuario.pacienteId, escopo.profissionalId!);
          if (anterior) {
            const { r } = await carregar(tx, ator, anterior.id, "alterar");
            if (
              r.prontuarioId !== prontuario.id ||
              r.tipo !== tipo ||
              r.sessaoId !== sessaoId ||
              r.adendoDeId !== (pai?.r.id ?? null)
            )
              throw new ConflitoAvaliacao("PEDIDO_DIVERGENTE");
            const original = obterChaves().abrir(
              r.conteudoInicialCifrado,
              contexto(ator.clinicaId, r.id),
            );
            if (original !== JSON.stringify(conteudo))
              throw new ConflitoAvaliacao("PEDIDO_DIVERGENTE");
            const leitura = await autorizar(tx, ator, "fisioterapia", "ler");
            await registrarEvento(tx, leitura, r.id, randomUUID());
            return { id: r.id, versao: r.versao, estado: r.estado, reutilizado: true };
          }
          if (
            sessaoId &&
            (await tx.registroFisioterapia.findFirst({
              where: { sessaoId, tipo: "evolucao" },
              select: { id: true },
            }))
          )
            throw new ConflitoAvaliacao("SESSAO_EVOLUIDA");
          const id = randomUUID(),
            cifra = await cifrarPersistente(
              tx,
              obterChaves(),
              JSON.stringify(conteudo),
              contexto(ator.clinicaId, id),
            );
          const r = await tx.registroFisioterapia.create({
            data: {
              id,
              clinicaId: ator.clinicaId,
              pacienteId: prontuario.pacienteId,
              prontuarioId: prontuario.id,
              autorUsuarioId: ator.id,
              autorProfissionalId: escopo.profissionalId!,
              chaveCriacao: d.chavePedido,
              tipo,
              sessaoId,
              estado: tipo === "adendo" ? "finalizado" : "rascunho",
              adendoDeId: pai?.r.id ?? null,
              conteudoCifrado: cifra,
              conteudoInicialCifrado: cifra,
            },
          });
          await tx.eventoProntuario.create({
            data: { prontuarioId: prontuario.id, tipo, registroId: id },
          });
          await registrarEvento(tx, escopo, id, randomUUID());
          return { id: r.id, versao: r.versao, estado: r.estado, reutilizado: false };
        }
        const { r, escopo } = await carregar(tx, ator, d.registroId, "alterar", true);
        if (r.versao !== d.versao) throw new ConflitoAvaliacao("VERSAO");
        if (r.estado !== "rascunho" || r.tipo === "adendo")
          throw new ConflitoAvaliacao("FINALIZADO");
        if (r.sessaoId)
          await validarSessao(tx, ator, r.sessaoId, r.pacienteId, r.autorProfissionalId);
        let atualizado: RegistroFisioterapia;
        if (d.acao === "editar") {
          const conteudo = validarConteudoFisio(r.tipo, d.conteudo);
          const cifra = await cifrarPersistente(
            tx,
            obterChaves(),
            JSON.stringify(conteudo),
            contexto(ator.clinicaId, r.id),
          );
          atualizado = await tx.registroFisioterapia.update({
            where: { id: r.id, versao: d.versao },
            data: { conteudoCifrado: cifra, versao: { increment: 1 } },
          });
        } else {
          validarConteudoFisio(
            r.tipo,
            JSON.parse(obterChaves().abrir(r.conteudoCifrado, contexto(ator.clinicaId, r.id))),
            true,
          );
          atualizado = await tx.registroFisioterapia.update({
            where: { id: r.id, versao: d.versao },
            data: { estado: "finalizado", versao: { increment: 1 } },
          });
          await tx.eventoProntuario.create({
            data: { prontuarioId: r.prontuarioId, tipo: "finalizacao", registroId: r.id },
          });
        }
        await registrarEvento(tx, escopo, r.id, randomUUID());
        return {
          id: atualizado.id,
          versao: atualizado.versao,
          estado: atualizado.estado,
          reutilizado: false,
        };
      });
    },
    async ler(ator: Solicitante, registroId: string) {
      z.uuid().parse(registroId);
      return banco.$transaction(async (tx) => {
        const { r, escopo } = await carregar(tx, ator, registroId, "ler");
        const aberto = JSON.parse(
          obterChaves().abrir(r.conteudoCifrado, contexto(ator.clinicaId, r.id)),
        );
        const conteudo = validarConteudoFisio(r.tipo, aberto);
        await registrarEvento(tx, escopo, r.id, randomUUID());
        return { ...meta(r, ator), conteudo };
      });
    },
    async sessoes(ator: Solicitante, dados: unknown) {
      const d = z
        .strictObject({ prontuarioId: z.uuid(), depois: z.uuid().optional() })
        .parse(dados);
      return banco.$transaction(async (tx) => {
        const { r: p, escopo } = await raiz(tx, ator, d.prontuarioId, "criar");
        const where: Prisma.SessaoWhereInput = {
          clinicaId: ator.clinicaId,
          pacienteId: p.pacienteId,
          profissionalId: escopo.profissionalId,
          status: "compareceu",
          inicio: { lte: new Date() },
          snapshot: { path: ["especialidade"], equals: "fisioterapia" },
          registrosFisioterapia: { none: { tipo: "evolucao" } },
        };
        if (
          d.depois &&
          !(await tx.sessao.findFirst({
            where: { AND: [where, { id: d.depois }] },
            select: { id: true },
          }))
        )
          throw new AcessoNegado();
        const rows = await tx.sessao.findMany({
          where,
          orderBy: [{ inicio: "desc" }, { id: "desc" }],
          take: 21,
          ...(d.depois ? { cursor: { id: d.depois }, skip: 1 } : {}),
          select: { id: true, inicio: true, fim: true },
        });
        const leitura = await autorizar(tx, ator, "fisioterapia", "ler");
        await registrarEvento(tx, leitura, p.id, randomUUID());
        return {
          itens: rows
            .slice(0, 20)
            .map((s) => ({ id: s.id, inicio: s.inicio.toISOString(), fim: s.fim.toISOString() })),
          proximo: rows.length > 20 ? rows[19].id : null,
        };
      });
    },
    async listar(ator: Solicitante, dados: unknown) {
      const d = z
        .strictObject({
          prontuarioId: z.uuid(),
          depois: z.uuid().optional(),
          categoria: z.enum(["avaliacao", "acompanhamento"]).default("avaliacao"),
        })
        .parse(dados);
      return banco.$transaction(async (tx) => {
        const { r: prontuario, escopo } = await raiz(tx, ator, d.prontuarioId, "listar");
        const categoria =
          d.categoria === "avaliacao"
            ? Prisma.sql`(r.tipo='avaliacao' OR (r.tipo='adendo' AND EXISTS (SELECT 1 FROM "RegistroFisioterapia" p WHERE p.id=r."adendoDeId" AND p.tipo='avaliacao')))`
            : Prisma.sql`(r.tipo IN ('evolucao','plano','exercicios') OR (r.tipo='adendo' AND EXISTS (SELECT 1 FROM "RegistroFisioterapia" p WHERE p.id=r."adendoDeId" AND p.tipo IN ('evolucao','plano','exercicios'))))`;
        let cursor = Prisma.empty;
        if (d.depois) {
          const anteriores = await tx.$queryRaw<{ id: string; criadoEm: Date }[]>(
            Prisma.sql`SELECT r.id,r."criadoEm" FROM "RegistroFisioterapia" r WHERE r.id=${d.depois}::uuid AND r."prontuarioId"=${prontuario.id}::uuid AND ${categoria} AND ${predicadoSql(escopo, "fisioterapia", "listar")}`,
          );
          const anterior = anteriores[0];
          if (!anterior) throw new AcessoNegado();
          cursor = Prisma.sql`AND (r."criadoEm",r.id)<(${anterior.criadoEm},${anterior.id}::uuid)`;
        }
        const rows = await tx.$queryRaw<Linha[]>(
          Prisma.sql`SELECT ${colunas} FROM "RegistroFisioterapia" r WHERE ${categoria} AND r."prontuarioId"=${prontuario.id}::uuid AND ${predicadoSql(escopo, "fisioterapia", "listar")} ${cursor} ORDER BY r."criadoEm" DESC,r.id DESC LIMIT 21`,
        );
        const pagina = rows.slice(0, 20),
          correlacao = randomUUID();
        await registrarEvento(tx, escopo, prontuario.id, correlacao);
        for (const item of pagina) await registrarEvento(tx, escopo, item.id, correlacao);
        return {
          itens: pagina.map((r) => meta(r, ator)),
          proximo: rows.length > 20 ? pagina.at(-1)!.id : null,
        };
      });
    },
  };
}
export type AvaliacaoLida = Awaited<ReturnType<ReturnType<typeof criarGestaoAvaliacoes>["ler"]>>;
export type ListaAvaliacoes = Awaited<
  ReturnType<ReturnType<typeof criarGestaoAvaliacoes>["listar"]>
>;

export type ListaSessoesEvolucao = Awaited<
  ReturnType<ReturnType<typeof criarGestaoAvaliacoes>["sessoes"]>
>;
