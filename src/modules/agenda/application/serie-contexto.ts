import { z } from "zod";
import { regraSemanalSchema } from "../domain/recorrencia/semanal";
import type { Prisma, PrismaClient } from "../../../shared/database/generated/prisma/client";
import {
  autorizar,
  carregarSujeito,
  type Solicitante,
} from "../../../shared/auth/policies/servidor";
import { AcessoNegado } from "../../../shared/auth/policies/erros";
import { filtroLeituraPrisma } from "../../../shared/auth/policies/filtros";
import { ErroAgenda } from "../domain/configuracao";
const camposSessao = {
  inicio: true,
  fim: true,
  status: true,
  versao: true,
  salaId: true,
  modalidade: true,
  ocupacaoId: true,
} as const;
export async function carregarSerieParaAlteracao(
  tx: Prisma.TransactionClient,
  ator: Solicitante,
  id: string,
) {
  const escopo = await autorizar(tx, ator, "agenda", "alterar");
  await tx.$queryRaw`SELECT id FROM "Clinica" WHERE id=${ator.clinicaId}::uuid FOR SHARE`;
  const serie = await tx.serieRecorrente.findFirst({
    where: {
      id,
      clinicaId: ator.clinicaId,
      ...(escopo.proprioProfissional ? { profissionalId: escopo.profissionalId! } : {}),
    },
    select: {
      id: true,
      pacienteId: true,
      profissionalId: true,
      servicoId: true,
      fusoHorario: true,
      regra: true,
      anteriorId: true,
      sucessora: { select: { id: true } },
    },
  });
  if (!serie)
    throw new ErroAgenda(404, "SERIE_INDISPONIVEL", "Série indisponível para este acesso.");
  if (escopo.proprioProfissional) {
    const sujeito = await carregarSujeito(tx, ator);
    const servico = await tx.servico.findFirst({
      where: { id: serie.servicoId, clinicaId: ator.clinicaId },
      select: { especialidade: true },
    });
    if (
      !servico ||
      !sujeito.profissional?.especialidades.some((e) => e === servico.especialidade) ||
      !sujeito.perfis.includes(
        servico.especialidade === "psicologia" ? "psicologo" : "fisioterapeuta",
      )
    )
      throw new AcessoNegado();
  }
  const leitura = await autorizar(tx, ator, "pacienteAdministrativo", "ler");
  if (
    !(await tx.paciente.findFirst({
      where: filtroLeituraPrisma(leitura, "pacienteAdministrativo", {
        id: serie.pacienteId,
        situacao: "ativo",
      }) as Prisma.PacienteWhereInput,
      select: { id: true },
    }))
  )
    throw new AcessoNegado();
  const clinica = await tx.clinica.findUniqueOrThrow({
    where: { id: ator.clinicaId },
    select: { fusoHorario: true },
  });
  if (clinica.fusoHorario !== serie.fusoHorario)
    throw new ErroAgenda(
      409,
      "FUSO_ALTERADO",
      "O fuso da clínica mudou desde a criação. Revise a série antes de alterar horários em lote.",
    );

  const [proprias, preservadas] = await Promise.all([
    tx.ocorrenciaSerie.findMany({
      where: { serieId: serie.id },
      take: 53,
      orderBy: { identidadeOriginal: "asc" },
      select: {
        id: true,
        sessaoId: true,
        identidadeOriginal: true,
        sessao: { select: camposSessao },
      },
    }),
    tx.posicaoPreservadaSerie.findMany({
      where: { serieId: serie.id },
      take: 53,
      orderBy: { identidadeOriginal: "asc" },
      select: {
        id: true,
        identidadeOriginal: true,
        origemOcorrenciaId: true,
        origemOcorrencia: { select: { sessaoId: true, sessao: { select: camposSessao } } },
      },
    }),
  ]);
  const originais = [
    ...proprias.map((o) => ({ ...o, preservada: false, origemOcorrenciaId: o.id })),
    ...preservadas.map((o) => ({
      id: o.id,
      identidadeOriginal: o.identidadeOriginal,
      sessaoId: o.origemOcorrencia.sessaoId,
      sessao: o.origemOcorrencia.sessao,
      preservada: true,
      origemOcorrenciaId: o.origemOcorrenciaId,
    })),
  ].sort((a, b) => a.identidadeOriginal.localeCompare(b.identidadeOriginal));
  return { serie, originais };
}
export function criarConsultaSerie(banco: PrismaClient) {
  return async (ator: Solicitante, id: string) => {
    z.uuid().parse(id);
    return banco.$transaction(async (tx) => {
      const { serie, originais } = await carregarSerieParaAlteracao(tx, ator, id);
      const [paciente, profissional, servico, sujeito] = await Promise.all([
        tx.paciente.findFirstOrThrow({
          where: { id: serie.pacienteId, clinicaId: ator.clinicaId },
          select: { nome: true, nomeSocial: true },
        }),
        tx.profissional.findFirstOrThrow({
          where: { id: serie.profissionalId, clinicaId: ator.clinicaId },
          select: { nome: true },
        }),
        tx.servico.findFirstOrThrow({
          where: { id: serie.servicoId, clinicaId: ator.clinicaId },
          select: { nome: true },
        }),
        carregarSujeito(tx, ator),
      ]);

      return {
        id: serie.id,
        anteriorId: serie.anteriorId,
        sucessoraId: serie.sucessora?.id ?? null,
        fusoHorario: serie.fusoHorario,
        modalidade: originais[0]?.sessao.modalidade ?? "presencial",
        regra: regraSemanalSchema.parse(serie.regra),
        pacienteNome: paciente.nomeSocial || paciente.nome,
        profissionalNome: profissional.nome,
        servicoNome: servico.nome,
        admin: sujeito.perfis.includes("admin"),
        ocorrencias: originais.map((o) => ({
          id: o.id,
          identidadeOriginal: o.identidadeOriginal,
          sessaoId: o.sessaoId,
          inicio: o.sessao.inicio.toISOString(),
          fim: o.sessao.fim.toISOString(),
          status: o.sessao.status,
          preservada: o.preservada,
        })),
      };
    });
  };
}
export type DetalheSerie = Awaited<ReturnType<ReturnType<typeof criarConsultaSerie>>>;
