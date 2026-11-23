import { z } from "zod";
import type { PrismaClient } from "../../../shared/database/generated/prisma/client";
import { autorizar, type Solicitante } from "../../../shared/auth/policies/servidor";
import { AcessoNegado } from "../../../shared/auth/policies/erros";
import { normalizarNome } from "../../pacientes/domain/paciente";
import { dataFinanceiraNoFuso } from "../domain/cobrancas";
export function criarOpcoesCobrancas(banco: PrismaClient) {
  return {
    async pacientes(ator: Solicitante, entrada: unknown) {
      const d = z
        .strictObject({ termo: z.string().trim().min(2).max(80), depois: z.uuid().optional() })
        .parse(entrada);
      return banco.$transaction(async (tx) => {
        await autorizar(tx, ator, "financeiro", "listar");
        const termo = normalizarNome(d.termo),
          where = {
            clinicaId: ator.clinicaId,
            situacao: "ativo",
            arquivadoEm: null,
            OR: [{ nomeBusca: { contains: termo } }, { nomeSocialBusca: { contains: termo } }],
          };
        if (
          d.depois &&
          !(await tx.paciente.findFirst({
            where: { ...where, id: d.depois },
            select: { id: true },
          }))
        )
          throw new AcessoNegado();
        const linhas = await tx.paciente.findMany({
          where: { ...where, ...(d.depois ? { id: { gt: d.depois } } : {}) },
          select: { id: true, nome: true, nomeSocial: true, documento: true },
          orderBy: { id: "asc" },
          take: 21,
        });
        return {
          itens: linhas.slice(0, 20).map((p) => ({
            id: p.id,
            nome: p.nome,
            nomeSocial: p.nomeSocial,
            documentoFinal: p.documento?.slice(-4) ?? null,
          })),
          proximo: linhas.length > 20 ? linhas[19].id : null,
        };
      });
    },
    async responsaveis(ator: Solicitante, entrada: unknown) {
      const d = z
        .strictObject({ pacienteId: z.uuid(), depois: z.uuid().optional() })
        .parse(entrada);
      return banco.$transaction(async (tx) => {
        await autorizar(tx, ator, "financeiro", "listar");
        if (
          !(await tx.paciente.findFirst({
            where: {
              id: d.pacienteId,
              clinicaId: ator.clinicaId,
              situacao: "ativo",
              arquivadoEm: null,
            },
            select: { id: true },
          }))
        )
          throw new AcessoNegado();
        const c = await tx.clinica.findUniqueOrThrow({
            where: { id: ator.clinicaId },
            select: { fusoHorario: true },
          }),
          hoje = new Date(`${dataFinanceiraNoFuso(new Date(), c.fusoHorario)}T00:00:00Z`);
        const where = {
          pacienteId: d.pacienteId,
          ativo: true,
          verificadoEm: { lte: hoje },
          OR: [{ validadeAte: null }, { validadeAte: { gte: hoje } }],
        };
        if (
          d.depois &&
          !(await tx.responsavelPaciente.findFirst({
            where: { ...where, id: d.depois },
            select: { id: true },
          }))
        )
          throw new AcessoNegado();
        const itens = await tx.responsavelPaciente.findMany({
          where: { ...where, ...(d.depois ? { id: { gt: d.depois } } : {}) },
          select: { id: true, nome: true, parentesco: true },
          orderBy: { id: "asc" },
          take: 21,
        });
        return { itens: itens.slice(0, 20), proximo: itens.length > 20 ? itens[19].id : null };
      });
    },
  };
}
