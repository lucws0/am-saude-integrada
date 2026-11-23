import { z } from "zod";
import { Prisma, type PrismaClient } from "../../../shared/database/generated/prisma/client";
import { autorizar, type Solicitante } from "../../../shared/auth/policies/servidor";
import { filtroLeituraPrisma, filtroAlteracaoPrisma } from "../../../shared/auth/policies/filtros";
import {
  exigirRepresentacao,
  hojeDaClinica,
  registrarResponsavel,
  registrarExcecao,
} from "./representacao";
import {
  cpfValido,
  normalizarNome,
  buscaPacienteSchema,
  criarPacienteSchema,
  editarPacienteSchema,
  arquivarPacienteSchema,
  NOME_ANONIMIZADO,
  ehAnonimizado,
  ConflitoPaciente,
  PacienteNaoEncontrado,
} from "../domain/paciente";

const resumo = {
  id: true,
  nome: true,
  nomeSocial: true,
  nascimento: true,
  situacao: true,
  versao: true,
} satisfies Prisma.PacienteSelect;
const detalhe = {
  ...resumo,
  documento: true,
  telefone: true,
  email: true,
  logradouro: true,
  numero: true,
  complemento: true,
  bairro: true,
  cidade: true,
  uf: true,
  cep: true,
} satisfies Prisma.PacienteSelect;
type Linha = Prisma.PacienteGetPayload<{ select: typeof detalhe }>;
function dto<T extends { nascimento: Date }>(p: T) {
  return { ...p, nascimento: p.nascimento.toISOString().slice(0, 10) };
}
export type PacienteDetalhe = ReturnType<typeof dto<Linha>>;
export type ListaPacientes = {
  pacientes: ReturnType<typeof dto<Prisma.PacienteGetPayload<{ select: typeof resumo }>>>[];
  proximo: string | null;
};
function leitura(
  escopo: Awaited<ReturnType<typeof autorizar>>,
  negocio: Prisma.PacienteWhereInput,
) {
  return filtroLeituraPrisma(
    escopo,
    "pacienteAdministrativo",
    negocio,
  ) as Prisma.PacienteWhereInput;
}
async function preparar(
  tx: Prisma.TransactionClient,
  clinicaId: string,
  dados: z.infer<typeof criarPacienteSchema>,
  id?: string,
) {
  const { confirmarDuplicidade, responsavelInicial, excecaoInicial, ...campos } = dados;
  void responsavelInicial;
  void excecaoInicial;
  const clinica = await tx.clinica.findUniqueOrThrow({
    where: { id: clinicaId },
    select: { fusoHorario: true },
  });
  const partes = new Intl.DateTimeFormat("en-CA", {
    timeZone: clinica.fusoHorario,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());
  const valor = (tipo: string) => partes.find((p) => p.type === tipo)!.value;
  if (campos.nascimento > `${valor("year")}-${valor("month")}-${valor("day")}`)
    throw new z.ZodError([
      { code: "custom", path: ["nascimento"], message: "Nascimento não pode estar no futuro." },
    ]);
  const nomeBusca = normalizarNome(campos.nome);
  const nascimento = new Date(`${campos.nascimento}T00:00:00.000Z`);
  if (
    campos.documento &&
    (await tx.paciente.count({
      where: { clinicaId, documento: campos.documento, ...(id ? { id: { not: id } } : {}) },
    }))
  )
    throw new ConflitoPaciente("CPF_DUPLICADO");
  if (
    !confirmarDuplicidade &&
    (await tx.paciente.count({
      where: { clinicaId, nomeBusca, nascimento, ...(id ? { id: { not: id } } : {}) },
    }))
  )
    throw new ConflitoPaciente("DUPLICIDADE_POSSIVEL");
  return {
    ...campos,
    nascimento,
    nomeBusca,
    nomeSocialBusca: campos.nomeSocial ? normalizarNome(campos.nomeSocial) : null,
  };
}
async function comConflito<T>(acao: () => Promise<T>) {
  try {
    return await acao();
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002")
      throw new ConflitoPaciente("CPF_DUPLICADO");
    throw e;
  }
}
export function criarGestaoPacientes(banco: PrismaClient) {
  return {
    async listar(ator: Solicitante, entrada: unknown = {}): Promise<ListaPacientes> {
      return banco.$transaction(async (tx) => {
        const escopo = await autorizar(tx, ator, "pacienteAdministrativo", "listar");
        const b = buscaPacienteSchema.parse(entrada),
          termo = normalizarNome(b.termo);
        const where = leitura(escopo, {
          ...(b.situacao === "todos"
            ? {}
            : b.situacao === "anonimizado"
              ? { situacao: "arquivado", nomeBusca: NOME_ANONIMIZADO }
              : { situacao: b.situacao }),
          ...(b.depois ? { id: { gt: b.depois } } : {}),
          ...(termo
            ? cpfValido(b.termo)
              ? { documento: b.termo.replace(/\D/g, "") }
              : {
                  OR: [
                    { nomeBusca: { contains: termo } },
                    { nomeSocialBusca: { contains: termo } },
                  ],
                }
            : {}),
        });
        const linhas = await tx.paciente.findMany({
          where,
          select: resumo,
          orderBy: { id: "asc" },
          take: 21,
        });
        return {
          pacientes: linhas.slice(0, 20).map(dto),
          proximo: linhas.length > 20 ? linhas[19].id : null,
        };
      });
    },
    async consultar(ator: Solicitante, id: string) {
      z.uuid().parse(id);
      return banco.$transaction(async (tx) => {
        const escopo = await autorizar(tx, ator, "pacienteAdministrativo", "ler");
        const p = await tx.paciente.findFirst({ where: leitura(escopo, { id }), select: detalhe });
        return p ? dto(p) : null;
      });
    },
    async criar(ator: Solicitante, entrada: unknown) {
      return comConflito(() =>
        banco.$transaction(async (tx) => {
          const escopo = await autorizar(tx, ator, "pacienteAdministrativo", "criar");
          // Serializa a detecção de homônimos por clínica, inclusive entre instâncias.
          await tx.$queryRaw`SELECT true FROM pg_advisory_xact_lock(hashtextextended(${escopo.clinicaId}, 20261101))`;
          const dados = criarPacienteSchema.parse(entrada);
          const data = await preparar(tx, escopo.clinicaId, dados);
          const paciente = await tx.paciente.create({
            data: { ...data, clinicaId: escopo.clinicaId },
            select: detalhe,
          });
          const hoje = await hojeDaClinica(tx, escopo.clinicaId);
          if (dados.responsavelInicial)
            await registrarResponsavel(tx, paciente.id, ator.id, dados.responsavelInicial, hoje);
          if (dados.excecaoInicial)
            await registrarExcecao(tx, paciente.id, ator, dados.excecaoInicial, hoje);
          await exigirRepresentacao(tx, paciente.id, paciente.nascimento, hoje);
          return dto(paciente);
        }),
      );
    },
    async editar(ator: Solicitante, id: string, entrada: unknown) {
      z.uuid().parse(id);
      return comConflito(() =>
        banco.$transaction(async (tx) => {
          const escopo = await autorizar(tx, ator, "pacienteAdministrativo", "alterar");
          await tx.$queryRaw`SELECT true FROM pg_advisory_xact_lock(hashtextextended(${escopo.clinicaId}, 20261101))`;
          const { versao, ...dados } = editarPacienteSchema.parse(entrada);
          const where = filtroAlteracaoPrisma(escopo, "pacienteAdministrativo", {
            id,
            versao,
          }) as Prisma.PacienteWhereInput;
          const base = filtroAlteracaoPrisma(escopo, "pacienteAdministrativo", {
            id,
          }) as Prisma.PacienteWhereInput;
          const atual = await tx.paciente.findFirst({
            where: base,
            select: { versao: true, nascimento: true, nomeBusca: true },
          });
          if (!atual) throw new PacienteNaoEncontrado();
          if (ehAnonimizado(atual)) throw new ConflitoPaciente("PACIENTE_ANONIMIZADO");
          if (atual.versao !== versao) throw new ConflitoPaciente("VERSAO_DESATUALIZADA");
          const data = await preparar(tx, escopo.clinicaId, dados, id);
          if (atual.nascimento.getTime() !== data.nascimento.getTime())
            await exigirRepresentacao(
              tx,
              id,
              data.nascimento,
              await hojeDaClinica(tx, ator.clinicaId),
            );
          const r = await tx.paciente.updateMany({
            where,
            data: { ...data, versao: { increment: 1 } },
          });
          if (!r.count) throw new ConflitoPaciente("VERSAO_DESATUALIZADA");
          return dto(await tx.paciente.findFirstOrThrow({ where: base, select: detalhe }));
        }),
      );
    },
    async arquivar(ator: Solicitante, id: string, entrada: unknown) {
      z.uuid().parse(id);
      return banco.$transaction(async (tx) => {
        const escopo = await autorizar(tx, ator, "pacienteAdministrativo", "alterar");
        const dados = arquivarPacienteSchema.parse(entrada);
        const base = filtroAlteracaoPrisma(escopo, "pacienteAdministrativo", {
          id,
        }) as Prisma.PacienteWhereInput;
        const atual = await tx.paciente.findFirst({
          where: base,
          select: { id: true, nomeBusca: true },
        });
        if (!atual) throw new PacienteNaoEncontrado();
        if (ehAnonimizado(atual)) throw new ConflitoPaciente("PACIENTE_ANONIMIZADO");
        if (!dados.arquivar) {
          const p = await tx.paciente.findFirstOrThrow({
            where: base,
            select: { nascimento: true },
          });
          await exigirRepresentacao(tx, id, p.nascimento, await hojeDaClinica(tx, ator.clinicaId));
        }
        const where = filtroAlteracaoPrisma(escopo, "pacienteAdministrativo", {
          id,
          versao: dados.versao,
        }) as Prisma.PacienteWhereInput;
        const r = await tx.paciente.updateMany({
          where,
          data: {
            situacao: dados.arquivar ? "arquivado" : "ativo",
            arquivadoEm: dados.arquivar ? new Date() : null,
            arquivadoPorId: dados.arquivar ? ator.id : null,
            versao: { increment: 1 },
          },
        });
        if (!r.count) throw new ConflitoPaciente("VERSAO_DESATUALIZADA");
        return dto(await tx.paciente.findFirstOrThrow({ where: base, select: detalhe }));
      });
    },
  };
}
