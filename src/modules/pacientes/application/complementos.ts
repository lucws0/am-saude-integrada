import { z } from "zod";
import { Prisma, type PrismaClient } from "../../../shared/database/generated/prisma/client";
import { autorizar, type Solicitante } from "../../../shared/auth/policies/servidor";
import { filtroLeituraPrisma } from "../../../shared/auth/policies/filtros";
import { predicadoSql } from "../../../shared/auth/policies/sql";
import { complementoMutacaoSchema } from "../domain/complementos";
import { ConflitoPaciente, PacienteNaoEncontrado } from "../domain/paciente";
import {
  ErroComplemento,
  auditarCadastro,
  date,
  hojeDaClinica,
  estadoRepresentacao,
  registrarResponsavel,
  registrarExcecao,
  exigirAdminExcecao,
} from "./representacao";

const contatoSelect = {
  id: true,
  nome: true,
  parentesco: true,
  telefone: true,
  email: true,
  emergencia: true,
  ativo: true,
} satisfies Prisma.ContatoPacienteSelect;
const responsavelSelect = {
  id: true,
  nome: true,
  parentesco: true,
  telefone: true,
  email: true,
  tipo: true,
  verificacaoReferencia: true,
  verificadoEm: true,
  validadeAte: true,
  restricoes: true,
  ativo: true,
} satisfies Prisma.ResponsavelPacienteSelect;
const planoSelect = {
  id: true,
  operadora: true,
  plano: true,
  matricula: true,
  validadeAte: true,
  ativo: true,
} satisfies Prisma.PlanoPacienteSelect;
const iso = (d: Date | null) => d?.toISOString().slice(0, 10) ?? null;
async function carregar(
  tx: Prisma.TransactionClient,
  pacienteId: string,
  nascimento: Date,
  versao: number,
  hoje: string,
) {
  const contatos = await tx.contatoPaciente.findMany({
    where: { pacienteId },
    select: contatoSelect,
    orderBy: [{ ativo: "desc" }, { criadoEm: "desc" }],
    take: 20,
  });
  const responsaveis = await tx.responsavelPaciente.findMany({
    where: { pacienteId },
    select: responsavelSelect,
    orderBy: [{ ativo: "desc" }, { criadoEm: "desc" }],
    take: 20,
  });
  const planos = await tx.planoPaciente.findMany({
    where: { pacienteId },
    select: planoSelect,
    orderBy: [{ ativo: "desc" }, { criadoEm: "desc" }],
    take: 20,
  });
  const excecoes = await tx.excecaoRepresentacao.findMany({
    where: { pacienteId },
    select: {
      id: true,
      justificativa: true,
      reavaliarEm: true,
      autorizadaEm: true,
      revogadaEm: true,
    },
    orderBy: { autorizadaEm: "desc" },
    take: 10,
  });
  return {
    versao,
    representacao: await estadoRepresentacao(tx, pacienteId, nascimento, hoje),
    contatos,
    responsaveis: responsaveis.map((r) => ({
      ...r,
      verificadoEm: iso(r.verificadoEm)!,
      validadeAte: iso(r.validadeAte),
    })),
    planos: planos.map((p) => ({ ...p, validadeAte: iso(p.validadeAte) })),
    excecoes: excecoes.map((e) => ({
      ...e,
      reavaliarEm: iso(e.reavaliarEm)!,
      autorizadaEm: e.autorizadaEm.toISOString(),
      revogadaEm: e.revogadaEm?.toISOString() ?? null,
    })),
  };
}
export type ComplementosPaciente = Awaited<ReturnType<typeof carregar>>;
export function criarGestaoComplementos(banco: PrismaClient) {
  return {
    async consultar(ator: Solicitante, pacienteId: string) {
      z.uuid().parse(pacienteId);
      return banco.$transaction(async (tx) => {
        const escopo = await autorizar(tx, ator, "pacienteAdministrativo", "ler");
        const p = await tx.paciente.findFirst({
          where: filtroLeituraPrisma(escopo, "pacienteAdministrativo", {
            id: pacienteId,
          }) as Prisma.PacienteWhereInput,
          select: { nascimento: true, versao: true },
        });
        if (!p) throw new PacienteNaoEncontrado();
        return carregar(
          tx,
          pacienteId,
          p.nascimento,
          p.versao,
          await hojeDaClinica(tx, ator.clinicaId),
        );
      });
    },
    async alterar(ator: Solicitante, pacienteId: string, entrada: unknown) {
      z.uuid().parse(pacienteId);
      return banco.$transaction(async (tx) => {
        const escopo = await autorizar(tx, ator, "pacienteAdministrativo", "alterar");
        const dados = complementoMutacaoSchema.parse(entrada);
        const [p] = await tx.$queryRaw<{ nascimento: Date; versao: number }[]>(
          Prisma.sql`SELECT r.nascimento, r.versao FROM "Paciente" r WHERE r.id = ${pacienteId}::uuid AND ${predicadoSql(escopo, "pacienteAdministrativo", "alterar")} FOR UPDATE`,
        );
        if (!p) throw new PacienteNaoEncontrado();
        if (p.versao !== dados.versao) throw new ConflitoPaciente("VERSAO_DESATUALIZADA");
        const hoje = await hojeDaClinica(tx, ator.clinicaId);
        let entidadeId: string;
        switch (dados.acao) {
          case "salvar_contato": {
            if (dados.id) {
              if (
                !(
                  await tx.contatoPaciente.updateMany({
                    where: { id: dados.id, pacienteId, ativo: true },
                    data: dados.dados,
                  })
                ).count
              )
                throw new PacienteNaoEncontrado();
              entidadeId = dados.id;
            } else {
              if ((await tx.contatoPaciente.count({ where: { pacienteId, ativo: true } })) >= 10)
                throw new ErroComplemento(
                  "LIMITE",
                  "O limite é de dez contatos ativos por paciente.",
                );
              entidadeId = (
                await tx.contatoPaciente.create({ data: { ...dados.dados, pacienteId } })
              ).id;
            }
            break;
          }
          case "salvar_responsavel": {
            if (
              dados.id &&
              !(
                await tx.responsavelPaciente.updateMany({
                  where: { id: dados.id, pacienteId, ativo: true },
                  data: { ativo: false },
                })
              ).count
            )
              throw new PacienteNaoEncontrado();
            if (dados.id)
              await auditarCadastro(tx, pacienteId, ator.id, "inativar_responsavel", dados.id);
            if ((await tx.responsavelPaciente.count({ where: { pacienteId, ativo: true } })) >= 5)
              throw new ErroComplemento("LIMITE", "O limite é de cinco responsáveis ativos.");
            await registrarResponsavel(tx, pacienteId, ator.id, dados.dados, hoje);
            entidadeId = "";
            break;
          }
          case "salvar_plano": {
            const data = {
              ...dados.dados,
              validadeAte: dados.dados.validadeAte ? date(dados.dados.validadeAte) : null,
            };
            if (dados.id) {
              if (
                !(
                  await tx.planoPaciente.updateMany({
                    where: { id: dados.id, pacienteId, ativo: true },
                    data,
                  })
                ).count
              )
                throw new PacienteNaoEncontrado();
              entidadeId = dados.id;
            } else {
              if ((await tx.planoPaciente.count({ where: { pacienteId, ativo: true } })) >= 5)
                throw new ErroComplemento("LIMITE", "O limite é de cinco planos ativos.");
              entidadeId = (await tx.planoPaciente.create({ data: { ...data, pacienteId } })).id;
            }
            break;
          }
          case "autorizar_excecao":
            await registrarExcecao(tx, pacienteId, ator, dados.dados, hoje);
            entidadeId = "";
            break;
          case "revogar_excecao": {
            await exigirAdminExcecao(tx, ator);
            if (
              !(
                await tx.excecaoRepresentacao.updateMany({
                  where: { id: dados.id, pacienteId, revogadaEm: null },
                  data: { revogadaEm: new Date() },
                })
              ).count
            )
              throw new PacienteNaoEncontrado();
            entidadeId = dados.id;
            break;
          }
          default: {
            const where = { id: dados.id, pacienteId, ativo: true };
            const resultado =
              dados.acao === "inativar_contato"
                ? await tx.contatoPaciente.updateMany({ where, data: { ativo: false } })
                : dados.acao === "inativar_responsavel"
                  ? await tx.responsavelPaciente.updateMany({ where, data: { ativo: false } })
                  : await tx.planoPaciente.updateMany({ where, data: { ativo: false } });
            if (!resultado.count) throw new PacienteNaoEncontrado();
            entidadeId = dados.id;
          }
        }
        if (entidadeId) await auditarCadastro(tx, pacienteId, ator.id, dados.acao, entidadeId);
        await tx.paciente.update({ where: { id: pacienteId }, data: { versao: { increment: 1 } } });
        return carregar(tx, pacienteId, p.nascimento, p.versao + 1, hoje);
      });
    },
  };
}
