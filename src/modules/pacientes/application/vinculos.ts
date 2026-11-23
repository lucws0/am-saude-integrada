import { createHash } from "node:crypto";
import { z } from "zod";
import { Prisma, type PrismaClient } from "../../../shared/database/generated/prisma/client";
import { autorizar, type Solicitante } from "../../../shared/auth/policies/servidor";
import { filtroLeituraPrisma } from "../../../shared/auth/policies/filtros";
import { predicadoSql } from "../../../shared/auth/policies/sql";
import { PacienteNaoEncontrado, ConflitoPaciente } from "../domain/paciente";
import {
  vinculoMutacaoSchema,
  paginacaoVinculosSchema,
  profissionaisBuscaSchema,
  FINALIDADES,
} from "../domain/vinculos";
import { ErroComplemento, auditarCadastro, date, hojeDaClinica } from "./representacao";
import { menorDeIdade, dataCivil } from "../domain/datas";
const elegivel = (clinicaId: string): Prisma.ProfissionalWhereInput => ({
  clinicaId,
  ativo: true,
  usuario: { is: { clinicaId, ativo: true, desativadoEm: null } },
  OR: [
    {
      usuario: { is: { perfis: { some: { perfil: { codigo: "psicologo" } } } } },
      habilitacoes: { some: { ativo: true, especialidade: "psicologia", conselho: "CRP" } },
    },
    {
      usuario: { is: { perfis: { some: { perfil: { codigo: "fisioterapeuta" } } } } },
      habilitacoes: { some: { ativo: true, especialidade: "fisioterapia", conselho: "CREFITO" } },
    },
  ],
});
const falhar = (mensagem: string) => {
  throw new ErroComplemento("VINCULO_OU_TERMO_INVALIDO", mensagem);
};
async function signatario(
  tx: Prisma.TransactionClient,
  paciente: { id: string; nome: string; nascimento: Date },
  tipo: string,
  responsavelId: string | null | undefined,
  ocorridoEm: Date,
  hoje: string,
  fuso: string,
) {
  if (dataCivil(ocorridoEm, fuso) < paciente.nascimento.toISOString().slice(0, 10))
    falhar("A manifestação não pode ser anterior ao nascimento.");
  if (tipo === "paciente") {
    if (
      responsavelId ||
      menorDeIdade(paciente.nascimento.toISOString().slice(0, 10), dataCivil(ocorridoEm, fuso))
    )
      return falhar(
        "Para menor, registre um responsável legal conferido. Exceção administrativa não concede poderes de assinatura.",
      );
    return { signatario: tipo, signatarioNome: paciente.nome, responsavelId: null };
  }
  if (!responsavelId) return falhar("Selecione um responsável legal vigente.");
  const dia = date(dataCivil(ocorridoEm, fuso));
  const r = await tx.responsavelPaciente.findFirst({
    where: {
      id: responsavelId,
      pacienteId: paciente.id,
      ativo: true,
      verificadoEm: { lte: dia },
      AND: [
        { verificadoEm: { lte: date(hoje) } },
        { OR: [{ validadeAte: null }, { validadeAte: { gte: dia } }] },
        { OR: [{ validadeAte: null }, { validadeAte: { gte: date(hoje) } }] },
      ],
    },
    select: { nome: true },
  });
  if (!r)
    return falhar("Responsável não está vigente para este paciente e data. Confira seus poderes.");
  return { signatario: tipo, signatarioNome: r.nome, responsavelId };
}
const decisaoSelect = {
  id: true,
  finalidade: true,
  estado: true,
  termoCodigo: true,
  termoVersao: true,
  termoTexto: true,
  termoHash: true,
  baseLegalReferencia: true,
  signatario: true,
  signatarioNome: true,
  evidenciaReferencia: true,
  ocorridoEm: true,
  registradoEm: true,
  anteriorId: true,
} satisfies Prisma.ConsentimentoSelect;
async function carregar(
  tx: Prisma.TransactionClient,
  pacienteId: string,
  versao: number,
  params: z.infer<typeof paginacaoVinculosSchema>,
) {
  for (const [tipo, cursor] of [
    ["vinculo", params.depoisVinculo],
    ["consentimento", params.depoisConsentimento],
  ] as const) {
    if (!cursor) continue;
    const existe =
      tipo === "vinculo"
        ? await tx.vinculoAssistencial.findFirst({
            where: { id: cursor, pacienteId },
            select: { id: true },
          })
        : await tx.consentimento.findFirst({
            where: { id: cursor, pacienteId },
            select: { id: true },
          });
    if (!existe) falhar("Paginação inválida. Recarregue o histórico.");
  }
  const vinculos = await tx.vinculoAssistencial.findMany({
    where: { pacienteId },
    select: {
      id: true,
      ativo: true,
      iniciaEm: true,
      encerraEm: true,
      encerradoEm: true,
      motivoEncerramento: true,
      profissional: { select: { id: true, nome: true, ativo: true } },
    },
    orderBy: [{ registradoEm: "desc" }, { id: "desc" }],
    take: 21,
    ...(params.depoisVinculo ? { cursor: { id: params.depoisVinculo }, skip: 1 } : {}),
  });
  const consentimentos = await tx.consentimento.findMany({
    where: { pacienteId },
    select: decisaoSelect,
    orderBy: [{ registradoEm: "desc" }, { id: "desc" }],
    take: 21,
    ...(params.depoisConsentimento ? { cursor: { id: params.depoisConsentimento }, skip: 1 } : {}),
  });
  const atuais = [];
  for (const finalidade of Object.keys(FINALIDADES)) {
    const d = await tx.consentimento.findFirst({
      where: { pacienteId, finalidade },
      select: {
        id: true,
        finalidade: true,
        estado: true,
        termoCodigo: true,
        termoVersao: true,
        ocorridoEm: true,
      },
      orderBy: [{ registradoEm: "desc" }, { id: "desc" }],
    });
    if (d) atuais.push(d);
  }
  return {
    versao,
    agora: new Date().toISOString(),
    vinculos: vinculos.slice(0, 20).map((v) => ({
      ...v,
      iniciaEm: v.iniciaEm.toISOString(),
      encerraEm: v.encerraEm?.toISOString() ?? null,
      encerradoEm: v.encerradoEm?.toISOString() ?? null,
    })),
    consentimentos: consentimentos.slice(0, 20).map((c) => ({
      ...c,
      ocorridoEm: c.ocorridoEm.toISOString(),
      registradoEm: c.registradoEm.toISOString(),
    })),
    atuais: atuais.map((c) => ({ ...c, ocorridoEm: c.ocorridoEm.toISOString() })),
    proximoVinculo: vinculos.length > 20 ? vinculos[19].id : null,
    proximoConsentimento: consentimentos.length > 20 ? consentimentos[19].id : null,
  };
}
export type VinculosPaciente = Awaited<ReturnType<typeof carregar>>;
export function criarGestaoVinculos(banco: PrismaClient) {
  return {
    async consultar(ator: Solicitante, pacienteId: string, entrada: unknown = {}) {
      z.uuid().parse(pacienteId);
      const params = paginacaoVinculosSchema.parse(entrada);
      return banco.$transaction(async (tx) => {
        const escopo = await autorizar(tx, ator, "pacienteAdministrativo", "ler");
        const p = await tx.paciente.findFirst({
          where: filtroLeituraPrisma(escopo, "pacienteAdministrativo", {
            id: pacienteId,
          }) as Prisma.PacienteWhereInput,
          select: { versao: true },
        });
        if (!p) throw new PacienteNaoEncontrado();
        return carregar(tx, pacienteId, p.versao, params);
      });
    },
    async profissionais(ator: Solicitante, pacienteId: string, entrada: unknown = {}) {
      z.uuid().parse(pacienteId);
      const params = profissionaisBuscaSchema.parse(entrada);
      return banco.$transaction(async (tx) => {
        const escopo = await autorizar(tx, ator, "pacienteAdministrativo", "alterar");
        const [p] = await tx.$queryRaw<{ id: string }[]>(
          Prisma.sql`SELECT r.id FROM "Paciente" r WHERE r.id = ${pacienteId}::uuid AND ${predicadoSql(escopo, "pacienteAdministrativo", "alterar")}`,
        );
        if (!p) throw new PacienteNaoEncontrado();
        const itens = await tx.profissional.findMany({
          where: {
            AND: [
              elegivel(ator.clinicaId),
              ...(params.depois ? [{ id: { gt: params.depois } }] : []),
            ],
          },
          select: { id: true, nome: true },
          orderBy: { id: "asc" },
          take: 21,
        });
        return { itens: itens.slice(0, 20), depois: itens.length > 20 ? itens[19].id : null };
      });
    },
    async alterar(ator: Solicitante, pacienteId: string, entrada: unknown) {
      z.uuid().parse(pacienteId);
      return banco.$transaction(async (tx) => {
        const escopo = await autorizar(tx, ator, "pacienteAdministrativo", "alterar");
        const d = vinculoMutacaoSchema.parse(entrada);
        const [p] = await tx.$queryRaw<
          { id: string; nome: string; nascimento: Date; versao: number; situacao: string }[]
        >(
          Prisma.sql`SELECT r.id, r.nome, r.nascimento, r.versao, r.situacao FROM "Paciente" r WHERE r.id = ${pacienteId}::uuid AND ${predicadoSql(escopo, "pacienteAdministrativo", "alterar")} FOR UPDATE`,
        );
        if (!p) throw new PacienteNaoEncontrado();
        if (p.versao !== d.versao) throw new ConflitoPaciente("VERSAO_DESATUALIZADA");
        const agora = new Date();
        let entidadeId: string, acao: string;
        if (d.acao === "criar_vinculo") {
          if (p.situacao !== "ativo") falhar("Reative o paciente antes de criar vínculo.");
          // Lock também serializa mudanças de habilitação/estado do profissional.
          await tx.$queryRaw`SELECT id FROM "Profissional" WHERE id = ${d.profissionalId}::uuid FOR SHARE`;
          if (
            !(await tx.profissional.findFirst({
              where: { AND: [elegivel(ator.clinicaId), { id: d.profissionalId }] },
              select: { id: true },
            }))
          )
            falhar("Selecione um profissional ativo e habilitado da clínica.");
          const iniciaEm = new Date(d.iniciaEm),
            encerraEm = d.encerraEm ? new Date(d.encerraEm) : null;
          if (
            await tx.vinculoAssistencial.count({
              where: {
                pacienteId,
                profissionalId: d.profissionalId,
                ativo: true,
                AND: [
                  { OR: [{ encerraEm: null }, { encerraEm: { gt: iniciaEm } }] },
                  ...(encerraEm ? [{ iniciaEm: { lt: encerraEm } }] : []),
                ],
              },
            })
          )
            throw new ConflitoPaciente("VINCULO_SOBREPOSTO");
          entidadeId = (
            await tx.vinculoAssistencial.create({
              data: {
                pacienteId,
                profissionalId: d.profissionalId,
                clinicaId: ator.clinicaId,
                iniciaEm,
                encerraEm,
                registradoPorId: ator.id,
              },
            })
          ).id;
          acao = "criar_vinculo";
        } else if (d.acao === "encerrar_vinculo") {
          const v = await tx.vinculoAssistencial.findFirst({
            where: { id: d.id, pacienteId, clinicaId: ator.clinicaId, ativo: true },
          });
          if (!v) throw new PacienteNaoEncontrado();
          await tx.vinculoAssistencial.update({
            where: { id: v.id },
            data: {
              ativo: false,
              encerradoEm: agora,
              encerradoPorId: ator.id,
              motivoEncerramento: d.motivo,
            },
          });
          // Mantém intervalo originalmente informado, inclusive cancelamento antes do início.
          entidadeId = v.id;
          acao = "encerrar_vinculo";
        } else {
          const hoje = await hojeDaClinica(tx, ator.clinicaId);
          const { fusoHorario } = await tx.clinica.findUniqueOrThrow({
            where: { id: ator.clinicaId },
            select: { fusoHorario: true },
          });
          const dados = d.acao === "registrar_decisao" ? d.dados : d;
          const ocorridoEm = new Date(dados.ocorridoEm);
          if (ocorridoEm > agora) falhar("A decisão não pode estar no futuro.");
          const assinante = await signatario(
            tx,
            p,
            dados.signatario,
            dados.responsavelId,
            ocorridoEm,
            hoje,
            fusoHorario,
          );
          const origem =
            d.acao === "revogar_consentimento"
              ? await tx.consentimento.findFirst({ where: { id: d.id, pacienteId } })
              : null;
          if (d.acao === "revogar_consentimento" && !origem) throw new PacienteNaoEncontrado();
          const finalidade =
            origem?.finalidade ?? (d.acao === "registrar_decisao" ? d.dados.finalidade : "");
          const anterior = await tx.consentimento.findFirst({
            where: { pacienteId, finalidade },
            orderBy: [{ registradoEm: "desc" }, { id: "desc" }],
          });
          if (anterior && ocorridoEm < anterior.ocorridoEm)
            falhar("A data precisa ser igual ou posterior à decisão vigente desta finalidade.");
          if (
            d.acao === "revogar_consentimento" &&
            (anterior?.id !== origem!.id || origem!.estado !== "aceite")
          )
            falhar("Somente o aceite vigente pode ser revogado. Recarregue os dados.");
          let termo;
          if (d.acao === "registrar_decisao") {
            const a = d.dados;
            const termoHash = createHash("sha256").update(a.termoTexto, "utf8").digest("hex");
            // Mesmo código/versão na clínica não pode mudar texto, finalidade ou referência legal.
            const chave = JSON.stringify([ator.clinicaId, a.termoCodigo, a.termoVersao]);
            await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${chave}, 0))`;
            const existente = await tx.consentimento.findFirst({
              where: {
                termoCodigo: a.termoCodigo,
                termoVersao: a.termoVersao,
                paciente: { clinicaId: ator.clinicaId },
              },
            });
            if (
              existente &&
              (existente.termoHash !== termoHash ||
                existente.finalidade !== a.finalidade ||
                existente.baseLegalReferencia !== a.baseLegalReferencia)
            )
              falhar(
                "Este código e versão já possuem outro conteúdo. Registre uma nova versão do termo.",
              );
            termo = {
              finalidade,
              estado: a.estado,
              termoCodigo: a.termoCodigo,
              termoVersao: a.termoVersao,
              termoTexto: a.termoTexto,
              termoHash,
              baseLegalReferencia: a.baseLegalReferencia,
            };
          } else {
            const a = origem!;
            termo = {
              finalidade,
              estado: "revogacao",
              termoCodigo: a.termoCodigo,
              termoVersao: a.termoVersao,
              termoTexto: a.termoTexto,
              termoHash: a.termoHash,
              baseLegalReferencia: a.baseLegalReferencia,
            };
          }
          entidadeId = (
            await tx.consentimento.create({
              data: {
                ...termo,
                ...assinante,
                pacienteId,
                ocorridoEm,
                evidenciaReferencia: dados.evidenciaReferencia,
                registradoPorId: ator.id,
                anteriorId: anterior?.id ?? null,
              },
            })
          ).id;
          acao = "registrar_consentimento";
        }
        await auditarCadastro(tx, pacienteId, ator.id, acao, entidadeId);
        await tx.paciente.update({ where: { id: pacienteId }, data: { versao: { increment: 1 } } });
        return carregar(tx, pacienteId, p.versao + 1, {});
      });
    },
  };
}
