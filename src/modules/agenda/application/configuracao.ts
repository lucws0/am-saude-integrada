import { z } from "zod";
import { Prisma, type PrismaClient } from "../../../shared/database/generated/prisma/client";
import {
  autorizar,
  carregarSujeito,
  type Solicitante,
} from "../../../shared/auth/policies/servidor";
import { AcessoNegado } from "../../../shared/auth/policies/erros";
import {
  configuracaoMutacaoSchema,
  listaConfiguracaoSchema,
  periodoSchema,
  ErroAgenda,
} from "../domain/configuracao";
export async function acessoConfiguracao(
  tx: Prisma.TransactionClient,
  ator: Solicitante,
  profissionalId?: string,
  escrever = false,
) {
  const escopo = await autorizar(tx, ator, "agenda", "ler");
  const sujeito = await carregarSujeito(tx, ator),
    admin = sujeito.perfis.includes("admin");
  if (escrever && !admin) throw new AcessoNegado();
  if (profissionalId) {
    z.uuid().parse(profissionalId);
    if (escopo.proprioProfissional && profissionalId !== escopo.profissionalId)
      throw new AcessoNegado();
    if (
      !(await tx.profissional.findFirst({
        where: { id: profissionalId, clinicaId: ator.clinicaId },
        select: { id: true },
      }))
    )
      throw new ErroAgenda(404, "NAO_ENCONTRADO", "Profissional não encontrado.");
  }
  return { escopo, admin };
}
const conflito = () =>
  new ErroAgenda(409, "VERSAO_DESATUALIZADA", "Este cadastro mudou. Recarregue antes de salvar.");
export function criarConfiguracaoAgenda(banco: PrismaClient) {
  return {
    async listar(ator: Solicitante, entrada: unknown) {
      const d = listaConfiguracaoSchema.parse(entrada);
      return banco.$transaction(async (tx) => {
        const { escopo, admin } = await acessoConfiguracao(tx, ator);
        const pagina = d.depois ? { id: { gt: d.depois } } : {};
        const clinicaId = ator.clinicaId;
        if (d.tipo === "servico") {
          const itens = await tx.servico.findMany({
            where: { clinicaId, ...pagina },
            select: {
              id: true,
              nome: true,
              especialidade: true,
              modalidade: true,
              duracaoMin: true,
              ativo: true,
              versao: true,
            },
            orderBy: { id: "asc" },
            take: 21,
          });
          return {
            tipo: d.tipo,
            itens: itens.slice(0, 20),
            depois: itens.length > 20 ? itens[19].id : null,
            podeEditar: admin,
          };
        }
        if (d.tipo === "sala") {
          const itens = await tx.sala.findMany({
            where: { clinicaId, ...pagina },
            select: { id: true, nome: true, ativa: true, versao: true },
            orderBy: { id: "asc" },
            take: 21,
          });
          return {
            tipo: d.tipo,
            itens: itens.slice(0, 20).map(({ ativa, ...s }) => ({ ...s, ativo: ativa })),
            depois: itens.length > 20 ? itens[19].id : null,
            podeEditar: admin,
          };
        }
        const itens = await tx.profissional.findMany({
          where: {
            clinicaId,
            ...pagina,
            ...(escopo.proprioProfissional ? { id: escopo.profissionalId } : {}),
          },
          select: { id: true, nome: true, ativo: true, versao: true },
          orderBy: { id: "asc" },
          take: 21,
        });
        return {
          tipo: d.tipo,
          itens: itens.slice(0, 20),
          depois: itens.length > 20 ? itens[19].id : null,
          podeEditar: admin,
        };
      });
    },
    async disponibilidade(ator: Solicitante, id: string, entrada: unknown) {
      const d = periodoSchema.parse(entrada);
      return banco.$transaction(async (tx) => {
        const { admin } = await acessoConfiguracao(tx, ator, id);
        const config = await tx.disponibilidadeProfissional.findUnique({
          where: { profissionalId: id },
          select: { semana: true, versao: true },
        });
        const excecoes = await tx.excecaoDisponibilidade.findMany({
          where: {
            profissionalId: id,
            clinicaId: ator.clinicaId,
            data: { gte: new Date(d.inicio + "T00:00:00Z"), lte: new Date(d.fim + "T00:00:00Z") },
          },
          select: { id: true, data: true, janelas: true, versao: true },
          orderBy: { data: "asc" },
          take: 62,
        });
        const c = await tx.clinica.findUniqueOrThrow({
          where: { id: ator.clinicaId },
          select: { fusoHorario: true },
        });
        return {
          semana: config?.semana ?? [],
          versao: config?.versao ?? 0,
          excecoes: excecoes.map((e) => ({ ...e, data: e.data.toISOString().slice(0, 10) })),
          fusoHorario: c.fusoHorario,
          podeEditar: admin,
        };
      });
    },
    async salvar(ator: Solicitante, entrada: unknown) {
      return banco.$transaction(async (tx) => {
        await acessoConfiguracao(tx, ator, undefined, true);
        const d = configuracaoMutacaoSchema.parse(entrada);
        await tx.$queryRaw`SELECT id FROM "Clinica" WHERE id=${ator.clinicaId}::uuid FOR UPDATE`;
        let id: string;
        if (d.acao === "salvar_servico" || d.acao === "salvar_sala") {
          if (d.acao === "salvar_servico") {
            if (d.id) {
              const n = await tx.servico.updateMany({
                where: { id: d.id, clinicaId: ator.clinicaId, versao: d.versao },
                data: { ...d.dados, versao: { increment: 1 } },
              });
              if (!n.count) throw conflito();
              id = d.id;
            } else
              id = (await tx.servico.create({ data: { ...d.dados, clinicaId: ator.clinicaId } }))
                .id;
          } else {
            const dados = { nome: d.dados.nome, ativa: d.dados.ativo };
            if (d.id) {
              const n = await tx.sala.updateMany({
                where: { id: d.id, clinicaId: ator.clinicaId, versao: d.versao },
                data: { ...dados, versao: { increment: 1 } },
              });
              if (!n.count) throw conflito();
              id = d.id;
            } else
              id = (await tx.sala.create({ data: { ...dados, clinicaId: ator.clinicaId } })).id;
          }
        } else {
          await acessoConfiguracao(tx, ator, d.profissionalId, true);
          if (d.acao === "salvar_semana") {
            const atual = await tx.disponibilidadeProfissional.findUnique({
              where: { profissionalId: d.profissionalId },
            });
            if ((atual?.versao ?? 0) !== d.versao) throw conflito();
            id = (
              atual
                ? await tx.disponibilidadeProfissional.update({
                    where: { id: atual.id },
                    data: { semana: d.semana, versao: { increment: 1 } },
                  })
                : await tx.disponibilidadeProfissional.create({
                    data: {
                      clinicaId: ator.clinicaId,
                      profissionalId: d.profissionalId,
                      semana: d.semana,
                    },
                  })
            ).id;
          } else {
            const data = new Date(d.data + "T00:00:00Z");
            const atual = await tx.excecaoDisponibilidade.findUnique({
              where: { profissionalId_data: { profissionalId: d.profissionalId, data } },
            });
            if ((atual?.versao ?? 0) !== d.versao) throw conflito();
            id = (
              atual
                ? await tx.excecaoDisponibilidade.update({
                    where: { id: atual.id },
                    data: { janelas: d.janelas, versao: { increment: 1 } },
                  })
                : await tx.excecaoDisponibilidade.create({
                    data: {
                      clinicaId: ator.clinicaId,
                      profissionalId: d.profissionalId,
                      data,
                      janelas: d.janelas,
                    },
                  })
            ).id;
          }
        }
        await tx.eventoConfiguracaoAgenda.create({
          data: { clinicaId: ator.clinicaId, atorId: ator.id, acao: d.acao, entidadeId: id },
        });
        return { id };
      });
    },
  };
}
export type PaginaConfiguracao = Awaited<
  ReturnType<ReturnType<typeof criarConfiguracaoAgenda>["listar"]>
>;
export type DisponibilidadeAgenda = Awaited<
  ReturnType<ReturnType<typeof criarConfiguracaoAgenda>["disponibilidade"]>
>;
