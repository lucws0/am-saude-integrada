import { z } from "zod";
import type {
  Prisma,
  PrismaClient,
  ContratoMensalidade,
} from "../../../../shared/database/generated/prisma/client";
import { autorizar, type Solicitante } from "../../../../shared/auth/policies/servidor";
import { AcessoNegado } from "../../../../shared/auth/policies/erros";
import { travarRazao } from "../recebiveis";
import { dataFinanceiraNoFuso } from "../../domain/cobrancas";
import { projetarCompetenciaMensalidade } from "../../domain/mensalidades/contrato";
const civil = (d: Date) => d.toISOString().slice(0, 10);
async function projetar(
  tx: Prisma.TransactionClient,
  ator: Solicitante,
  linhas: ContratoMensalidade[],
) {
  const cl = await tx.clinica.findUniqueOrThrow({
    where: { id: ator.clinicaId },
    select: { fusoHorario: true },
  });
  const hoje = dataFinanceiraNoFuso(new Date(), cl.fusoHorario);
  const pacientes = await tx.paciente.findMany({
    where: { clinicaId: ator.clinicaId, id: { in: linhas.map((c) => c.pacienteId) } },
    select: { id: true, nome: true },
  });
  const servicos = await tx.servico.findMany({
    where: { clinicaId: ator.clinicaId, id: { in: linhas.map((c) => c.servicoId) } },
    select: { id: true, nome: true },
  });
  const profissionais = await tx.profissional.findMany({
    where: { clinicaId: ator.clinicaId, id: { in: linhas.map((c) => c.profissionalId) } },
    select: { id: true, nome: true },
  });
  const fins = await tx.encerramentoMensalidade.findMany({
    where: { clinicaId: ator.clinicaId, contratoId: { in: linhas.map((c) => c.id) } },
    select: { contratoId: true, encerraEm: true, motivo: true, criadoEm: true },
  });
  return linhas.map((c) => {
    const e = fins.find((v) => v.contratoId === c.id),
      fim =
        c.terminaEm && e
          ? c.terminaEm < e.encerraEm
            ? c.terminaEm
            : e.encerraEm
          : (c.terminaEm ?? e?.encerraEm ?? null),
      fimEfetivo = fim ? civil(fim) : null,
      iniciaEm = civil(c.iniciaEm);
    return {
      id: c.id,
      pacienteId: c.pacienteId,
      pacienteNome: pacientes.find((p) => p.id === c.pacienteId)?.nome ?? "Paciente",
      servicoId: c.servicoId,
      servicoNome: servicos.find((v) => v.id === c.servicoId)?.nome ?? "Serviço",
      profissionalId: c.profissionalId,
      profissionalNome:
        profissionais.find((v) => v.id === c.profissionalId)?.nome ?? "Profissional",
      valorMensalCentavos: c.valorMensalCentavos,
      diaVencimento: c.diaVencimento,
      iniciaEm,
      terminaEm: c.terminaEm ? civil(c.terminaEm) : null,
      fimEfetivo,
      estado:
        fimEfetivo && (fimEfetivo < iniciaEm || fimEfetivo < hoje)
          ? ("encerrado" as const)
          : iniciaEm > hoje
            ? ("aguardando_inicio" as const)
            : ("vigente" as const),
      encerramento: e
        ? { encerraEm: civil(e.encerraEm), motivo: e.motivo, criadoEm: e.criadoEm.toISOString() }
        : null,
      criadoEm: c.criadoEm.toISOString(),
      dataReferencia: hoje,
    };
  });
}
export function criarConsultaMensalidades(banco: PrismaClient) {
  return {
    async listar(ator: Solicitante, entrada: unknown) {
      const d = z
        .strictObject({ pacienteId: z.uuid().optional(), depois: z.uuid().optional() })
        .parse(entrada);
      return banco.$transaction(async (tx) => {
        await autorizar(tx, ator, "financeiro", "listar");
        await travarRazao(tx, ator.clinicaId);
        await autorizar(tx, ator, "financeiro", "listar");
        const filtro = {
          clinicaId: ator.clinicaId,
          ...(d.pacienteId ? { pacienteId: d.pacienteId } : {}),
        };
        const cursor = d.depois
          ? await tx.contratoMensalidade.findFirst({
              where: { ...filtro, id: d.depois },
              select: { criadoEm: true, id: true },
            })
          : null;
        if (d.depois && !cursor) throw new AcessoNegado();
        const linhas = await tx.contratoMensalidade.findMany({
          where: {
            ...filtro,
            ...(cursor
              ? {
                  OR: [
                    { criadoEm: { lt: cursor.criadoEm } },
                    { criadoEm: cursor.criadoEm, id: { lt: cursor.id } },
                  ],
                }
              : {}),
          },
          orderBy: [{ criadoEm: "desc" }, { id: "desc" }],
          take: 21,
        });
        const pagina = linhas.slice(0, 20);
        return {
          itens: await projetar(tx, ator, pagina),
          proximo: linhas.length > 20 ? pagina.at(-1)!.id : null,
        };
      });
    },
    async obter(ator: Solicitante, entrada: unknown) {
      const d = z
        .strictObject({
          id: z.uuid(),
          competencia: z
            .string()
            .regex(/^\d{4}-(0[1-9]|1[0-2])$/)
            .optional(),
        })
        .parse(entrada);
      return banco.$transaction(async (tx) => {
        await autorizar(tx, ator, "financeiro", "ler");
        await travarRazao(tx, ator.clinicaId);
        await autorizar(tx, ator, "financeiro", "ler");
        const c = await tx.contratoMensalidade.findFirst({
          where: { id: d.id, clinicaId: ator.clinicaId },
        });
        if (!c) throw new AcessoNegado();
        const [resumo] = await projetar(tx, ator, [c]);
        const responsavel = c.responsavelId
          ? await tx.responsavelPaciente.findFirst({
              where: { id: c.responsavelId, pacienteId: c.pacienteId },
              select: { id: true, nome: true },
            })
          : null;
        return {
          ...resumo,
          pagador: c.responsavelId
            ? {
                tipo: "responsavel" as const,
                responsavelId: c.responsavelId,
                nome: responsavel?.nome ?? "Responsável",
              }
            : { tipo: "paciente" as const, pacienteId: c.pacienteId, nome: resumo.pacienteNome },
          competenciaPrevista: projetarCompetenciaMensalidade({
            contrato: {
              id: c.id,
              clinicaId: c.clinicaId,
              pacienteId: c.pacienteId,
              servicoId: c.servicoId,
              profissionalId: c.profissionalId,
              valorMensalCentavos: c.valorMensalCentavos,
              diaVencimento: c.diaVencimento,
              iniciaEm: resumo.iniciaEm,
              terminaEm: resumo.terminaEm,
            },
            competencia: d.competencia ?? resumo.iniciaEm.slice(0, 7),
            encerramentoEm: resumo.encerramento?.encerraEm ?? null,
          }),
        };
      });
    },
  };
}
