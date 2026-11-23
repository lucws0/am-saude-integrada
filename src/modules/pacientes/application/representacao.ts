import { z } from "zod";
import type { Prisma } from "../../../shared/database/generated/prisma/client";
import { carregarSujeito, type Solicitante } from "../../../shared/auth/policies/servidor";
import { AcessoNegado } from "../../../shared/auth/policies/erros";
import { dataCivil, menorDeIdade } from "../domain/datas";
import { responsavelPacienteSchema, excecaoRepresentacaoSchema } from "../domain/complementos";

export class ErroComplemento extends Error {
  constructor(
    public codigo: string,
    mensagem: string,
  ) {
    super(mensagem);
  }
}
export const date = (s: string) => new Date(`${s}T00:00:00.000Z`);
export async function hojeDaClinica(tx: Prisma.TransactionClient, clinicaId: string) {
  const c = await tx.clinica.findUniqueOrThrow({
    where: { id: clinicaId },
    select: { fusoHorario: true },
  });
  return dataCivil(new Date(), c.fusoHorario);
}
export async function exigirAdminExcecao(tx: Prisma.TransactionClient, ator: Solicitante) {
  if (!(await carregarSujeito(tx, ator)).perfis.includes("admin")) throw new AcessoNegado();
}
export async function auditarCadastro(
  tx: Prisma.TransactionClient,
  pacienteId: string,
  atorId: string,
  acao: string,
  entidadeId: string,
) {
  // Somente metadados fechados. Nunca incluir nomes, matrícula, justificativa ou restrições.
  await tx.eventoCadastroPaciente.create({ data: { pacienteId, atorId, acao, entidadeId } });
}
export async function estadoRepresentacao(
  tx: Prisma.TransactionClient,
  pacienteId: string,
  nascimento: Date,
  hoje: string,
) {
  const menor = menorDeIdade(nascimento.toISOString().slice(0, 10), hoje);
  if (!menor) return { menor, regular: true, motivo: "maior" as const, hoje };
  if (
    await tx.responsavelPaciente.count({
      where: {
        pacienteId,
        ativo: true,
        verificadoEm: { lte: date(hoje) },
        OR: [{ validadeAte: null }, { validadeAte: { gte: date(hoje) } }],
      },
    })
  )
    return { menor, regular: true, motivo: "responsavel" as const, hoje };
  if (
    await tx.excecaoRepresentacao.count({
      where: { pacienteId, revogadaEm: null, reavaliarEm: { gte: date(hoje) } },
    })
  )
    return { menor, regular: true, motivo: "excecao" as const, hoje };
  return { menor, regular: false, motivo: "pendente" as const, hoje };
}
export async function exigirRepresentacao(
  tx: Prisma.TransactionClient,
  pacienteId: string,
  nascimento: Date,
  hoje: string,
) {
  if (!(await estadoRepresentacao(tx, pacienteId, nascimento, hoje)).regular)
    throw new ErroComplemento(
      "REPRESENTACAO_NECESSARIA",
      "Menor de idade precisa de responsável vigente ou exceção administrativa justificada.",
    );
}
export function validarConferencia(d: z.infer<typeof responsavelPacienteSchema>, hoje: string) {
  if (d.verificadoEm > hoje)
    throw new ErroComplemento("DATA_INVALIDA", "A conferência não pode estar no futuro.");
}
export async function registrarResponsavel(
  tx: Prisma.TransactionClient,
  pacienteId: string,
  atorId: string,
  d: z.infer<typeof responsavelPacienteSchema>,
  hoje: string,
) {
  validarConferencia(d, hoje);
  const novo = await tx.responsavelPaciente.create({
    data: {
      ...d,
      pacienteId,
      registradoPorId: atorId,
      verificadoEm: date(d.verificadoEm),
      validadeAte: d.validadeAte ? date(d.validadeAte) : null,
    },
  });
  await auditarCadastro(tx, pacienteId, atorId, "salvar_responsavel", novo.id);
  return novo;
}
export async function registrarExcecao(
  tx: Prisma.TransactionClient,
  pacienteId: string,
  ator: Solicitante,
  d: z.infer<typeof excecaoRepresentacaoSchema>,
  hoje: string,
) {
  await exigirAdminExcecao(tx, ator);
  if (d.reavaliarEm < hoje)
    throw new ErroComplemento("DATA_INVALIDA", "Escolha uma data de reavaliação a partir de hoje.");
  const anteriores = await tx.excecaoRepresentacao.findMany({
    where: { pacienteId, revogadaEm: null },
    select: { id: true },
  });
  for (const a of anteriores) {
    await tx.excecaoRepresentacao.update({ where: { id: a.id }, data: { revogadaEm: new Date() } });
    await auditarCadastro(tx, pacienteId, ator.id, "revogar_excecao", a.id);
  }
  const novo = await tx.excecaoRepresentacao.create({
    data: {
      pacienteId,
      justificativa: d.justificativa,
      reavaliarEm: date(d.reavaliarEm),
      autorizadaPorId: ator.id,
    },
  });
  await auditarCadastro(tx, pacienteId, ator.id, "autorizar_excecao", novo.id);
  return novo;
}
