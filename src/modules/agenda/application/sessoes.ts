import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import type { Prisma, PrismaClient } from "../../../shared/database/generated/prisma/client";
import {
  autorizar,
  carregarSujeito,
  type Solicitante,
} from "../../../shared/auth/policies/servidor";
import { AcessoNegado } from "../../../shared/auth/policies/erros";
import { filtroLeituraPrisma } from "../../../shared/auth/policies/filtros";
import { projetarDto } from "../../../shared/auth/policies/projecoes";
import { carregarChaveiro, type ChaveiroClinico } from "../../../shared/crypto/campos";
import { reservarEnvelope } from "../../../shared/crypto/persistencia";
import { registrarHistoricoPaciente } from "../../pacientes/application/registrar-historico";
import {
  agendamentoSchema,
  opcoesSessaoSchema,
  especialidadesHabilitadas,
} from "../domain/sessoes";
import { ErroAgenda } from "../domain/configuracao";
import { prepararDadosSessao } from "./preparar-sessao";
import { reservarRecursos } from "./reservas";
import { traduzirErroReserva } from "../infrastructure/reservas-postgres";
const indisponivel = () =>
  new ErroAgenda(404, "SESSAO_INDISPONIVEL", "Sessão ou seleção indisponível para este acesso.");
export async function agendarNaTransacao(
  tx: Prisma.TransactionClient,
  ator: Solicitante,
  entrada: unknown,
  obterChaves: () => ChaveiroClinico = carregarChaveiro,
  remarcadaDeId: string | null = null,
) {
  const d = agendamentoSchema.parse(entrada);
  const hash = createHash("sha256").update(JSON.stringify(d)).digest("hex");
  const escopo = await autorizar(tx, ator, "agenda", "criar");
  if (escopo.proprioProfissional && escopo.profissionalId !== d.profissionalId)
    throw new AcessoNegado();
  await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(hashtextextended(${`${ator.clinicaId}:${ator.id}:${d.chavePedido}`},0))`;
  const anterior = await tx.sessao.findUnique({
    where: {
      clinicaId_registradoPorId_chavePedido: {
        clinicaId: ator.clinicaId,
        registradoPorId: ator.id,
        chavePedido: d.chavePedido,
      },
    },
  });
  if (anterior) {
    if (anterior.pedidoHash !== hash)
      throw new ErroAgenda(
        409,
        "PEDIDO_DIVERGENTE",
        "Esse envio já foi usado com outros dados. Inicie um novo agendamento.",
      );
    return { id: anterior.id };
  }
  const preparacao = {
    profissionalId: d.profissionalId,
    servicoId: d.servicoId,
    salaId: d.salaId,
    modalidade: d.modalidade,
    inicio: d.inicio,
    duracaoMin: d.duracaoMin,
    motivoExcecao: d.motivoExcecao,
  };
  const snapshot = await prepararDadosSessao(tx, ator, preparacao);
  if (new Date(snapshot.inicio) <= new Date())
    throw new ErroAgenda(400, "HORARIO_PASSADO", "Selecione um horário futuro.");
  const leitura = await autorizar(tx, ator, "pacienteAdministrativo", "ler");
  const paciente = await tx.paciente.findFirst({
    where: filtroLeituraPrisma(leitura, "pacienteAdministrativo", {
      id: d.pacienteId,
      situacao: "ativo",
    }) as Prisma.PacienteWhereInput,
    select: { id: true },
  });
  if (!paciente) throw indisponivel();
  const vinculo = await tx.vinculoAssistencial.findFirst({
    where: {
      clinicaId: ator.clinicaId,
      pacienteId: d.pacienteId,
      profissionalId: d.profissionalId,
      ativo: true,
      finalidade: "assistencia",
      iniciaEm: { lte: new Date(snapshot.inicio) },
      OR: [{ encerraEm: null }, { encerraEm: { gte: new Date(snapshot.fim) } }],
    },
    select: { id: true },
  });
  if (!vinculo)
    throw new ErroAgenda(
      400,
      "VINCULO_INELEGIVEL",
      "Cadastre um vínculo assistencial ativo que cubra todo o horário da sessão.",
    );
  const id = randomUUID();
  const ocupacao = await reservarRecursos(tx, ator, {
    tipo: "sessao",
    referenciaId: id,
    profissionalId: d.profissionalId,
    pacienteId: d.pacienteId,
    salaId: snapshot.salaId ?? undefined,
    inicio: snapshot.inicio,
    fim: snapshot.fim,
  });
  let envelope: Prisma.InputJsonValue | undefined;
  if (d.linkTeleatendimento) {
    const chaves = obterChaves();
    envelope = await reservarEnvelope(
      tx,
      chaves,
      chaves.cifrarLinkSessao(d.linkTeleatendimento, {
        clinicaId: ator.clinicaId,
        recurso: "sessao",
        registroId: id,
        campo: "linkTeleatendimentoCifrado",
      }),
    );
  }
  // O intervalo é copiado da reserva no próprio PostgreSQL, sem nova conversão de fuso pelo driver.
  await tx.$executeRaw`
              INSERT INTO "Sessao" (id,"clinicaId","pacienteId","profissionalId","servicoId","salaId","ocupacaoId",inicio,fim,modalidade,snapshot,"linkTeleatendimentoCifrado","chavePedido","pedidoHash","registradoPorId","remarcadaDeId")
              SELECT ${id}::uuid,${ator.clinicaId}::uuid,${d.pacienteId}::uuid,${d.profissionalId}::uuid,${d.servicoId}::uuid,${snapshot.salaId}::uuid,o.id,o.inicio,o.fim,${d.modalidade},${JSON.stringify(snapshot)}::jsonb,${envelope ? JSON.stringify(envelope) : null}::jsonb,${d.chavePedido}::uuid,${hash},${ator.id}::uuid,${remarcadaDeId}::uuid
              FROM "OcupacaoAgenda" o WHERE o.id=${ocupacao.id}::uuid AND o."clinicaId"=${ator.clinicaId}::uuid`;
  const evento = await tx.eventoSessaoAgenda.create({
    data: { clinicaId: ator.clinicaId, sessaoId: id, atorId: ator.id, acao: "agendar" },
  });
  await registrarHistoricoPaciente(tx, {
    clinicaId: ator.clinicaId,
    pacienteId: d.pacienteId,
    profissionalId: d.profissionalId,
    origem: "agenda",
    codigo: "sessao_agendada",
    referenciaId: id,
    eventoOrigemId: evento.id,
    ocorridoEm: evento.ocorridoEm.toISOString(),
  });
  return { id };
}
export function criarGestaoSessoes(
  banco: PrismaClient,
  obterChaves: () => ChaveiroClinico = carregarChaveiro,
) {
  return {
    async agendar(ator: Solicitante, entrada: unknown) {
      try {
        return await banco.$transaction(
          async (tx) => {
            return agendarNaTransacao(tx, ator, entrada, obterChaves);
          },
          { timeout: 15000 },
        );
      } catch (e) {
        return traduzirErroReserva(e);
      }
    },
    async consultar(ator: Solicitante, id: string) {
      z.uuid().parse(id);
      return banco.$transaction(async (tx) => {
        let escopo;
        try {
          escopo = await autorizar(tx, ator, "agenda", "ler");
        } catch (e) {
          if (!(e instanceof AcessoNegado)) throw e;
          escopo = await autorizar(tx, ator, "agendaCobranca", "ler");
        }
        const s = await tx.sessao.findFirst({
          where: filtroLeituraPrisma(escopo, escopo.recurso, { id }) as Prisma.SessaoWhereInput,
          select: {
            id: true,
            clinicaId: true,
            pacienteId: true,
            profissionalId: true,
            salaId: true,
            inicio: true,
            fim: true,
            modalidade: true,
            status: true,
          },
        });
        if (!s) throw indisponivel();
        return projetarDto(escopo, s);
      });
    },
    async link(ator: Solicitante, id: string) {
      z.uuid().parse(id);
      return banco.$transaction(async (tx) => {
        await autorizar(tx, ator, "agenda", "ler");
        const sujeito = await carregarSujeito(tx, ator);
        const s = await tx.sessao.findFirst({
          where: {
            id,
            clinicaId: ator.clinicaId,
            profissionalId: sujeito.profissional?.id ?? "00000000-0000-4000-8000-000000000000",
          },
          select: {
            id: true,
            pacienteId: true,
            profissionalId: true,
            modalidade: true,
            status: true,
            snapshot: true,
            linkTeleatendimentoCifrado: true,
          },
        });
        const snapshot = s?.snapshot as { especialidade?: string } | undefined;
        const perfil = snapshot?.especialidade === "psicologia" ? "psicologo" : "fisioterapeuta";
        if (
          !s ||
          s.modalidade !== "online" ||
          ["cancelado", "remarcado"].includes(s.status) ||
          !sujeito.profissional?.ativo ||
          !sujeito.perfis.includes(perfil) ||
          !sujeito.profissional.especialidades.some((e) => e === snapshot?.especialidade)
        )
          throw new AcessoNegado();
        const agora = new Date();
        if (
          !(await tx.vinculoAssistencial.findFirst({
            where: {
              clinicaId: ator.clinicaId,
              pacienteId: s.pacienteId,
              profissionalId: s.profissionalId,
              ativo: true,
              finalidade: "assistencia",
              iniciaEm: { lte: agora },
              OR: [{ encerraEm: null }, { encerraEm: { gt: agora } }],
            },
            select: { id: true },
          }))
        )
          throw new AcessoNegado();
        const url = obterChaves().abrirLinkSessao(s.linkTeleatendimentoCifrado, {
          clinicaId: ator.clinicaId,
          recurso: "sessao",
          registroId: id,
          campo: "linkTeleatendimentoCifrado",
        });
        await tx.eventoSessaoAgenda.create({
          data: { clinicaId: ator.clinicaId, sessaoId: id, atorId: ator.id, acao: "ler_link" },
        });
        return { url };
      });
    },
    async opcoes(ator: Solicitante, entrada: unknown) {
      const d = opcoesSessaoSchema.parse(entrada);
      return banco.$transaction(async (tx) => {
        const escopo = await autorizar(tx, ator, "agenda", "criar");
        const pagina = { take: 21, orderBy: { id: "asc" as const } };
        const base = { clinicaId: ator.clinicaId, ...(d.depois ? { id: { gt: d.depois } } : {}) };
        let itens: { id: string; nome: string; especialidade?: string }[];
        if (d.tipo === "paciente") {
          const leitura = await autorizar(tx, ator, "pacienteAdministrativo", "ler");
          const pacientes = await tx.paciente.findMany({
            ...pagina,
            where: filtroLeituraPrisma(leitura, "pacienteAdministrativo", {
              ...base,
              situacao: "ativo",
            }) as Prisma.PacienteWhereInput,
            select: { id: true, nome: true, nomeSocial: true },
          });
          itens = pacientes.map((p) => ({ id: p.id, nome: p.nomeSocial || p.nome }));
        } else if (d.tipo === "profissional") {
          const leitura = await autorizar(tx, ator, "pacienteAdministrativo", "ler");
          if (
            !(await tx.paciente.findFirst({
              where: filtroLeituraPrisma(leitura, "pacienteAdministrativo", {
                id: d.pacienteId,
                situacao: "ativo",
              }) as Prisma.PacienteWhereInput,
              select: { id: true },
            }))
          )
            throw indisponivel();
          itens = await tx.profissional.findMany({
            ...pagina,
            where: {
              ...base,
              ativo: true,
              ...(escopo.proprioProfissional ? { id: escopo.profissionalId! } : {}),
              vinculos: {
                some: {
                  pacienteId: d.pacienteId,
                  clinicaId: ator.clinicaId,
                  ativo: true,
                  finalidade: "assistencia",
                },
              },
              usuario: {
                is: { clinicaId: ator.clinicaId, ativo: true, desativadoEm: null },
              },
              OR: [
                {
                  usuario: { is: { perfis: { some: { perfil: { codigo: "psicologo" } } } } },
                  habilitacoes: {
                    some: { ativo: true, especialidade: "psicologia", conselho: "CRP" },
                  },
                },
                {
                  usuario: { is: { perfis: { some: { perfil: { codigo: "fisioterapeuta" } } } } },
                  habilitacoes: {
                    some: { ativo: true, especialidade: "fisioterapia", conselho: "CREFITO" },
                  },
                },
              ],
            },
            select: { id: true, nome: true },
          });
        } else if (d.tipo === "servico") {
          let especialidades: ("psicologia" | "fisioterapia")[] | undefined;
          if (d.profissionalId) {
            const profissional = await tx.profissional.findFirst({
              where: {
                id: d.profissionalId,
                clinicaId: ator.clinicaId,
                ativo: true,
                usuario: { is: { clinicaId: ator.clinicaId, ativo: true, desativadoEm: null } },
                ...(d.pacienteId
                  ? {
                      vinculos: {
                        some: {
                          pacienteId: d.pacienteId,
                          clinicaId: ator.clinicaId,
                          ativo: true,
                          finalidade: "assistencia",
                        },
                      },
                    }
                  : {}),
              },
              select: {
                habilitacoes: {
                  where: { ativo: true },
                  select: { especialidade: true, conselho: true },
                },
                usuario: {
                  select: { perfis: { select: { perfil: { select: { codigo: true } } } } },
                },
              },
            });
            especialidades = especialidadesHabilitadas(
              profissional?.habilitacoes ?? [],
              profissional?.usuario?.perfis.map((p) => p.perfil.codigo) ?? [],
            );
          }
          itens = await tx.servico.findMany({
            ...pagina,
            where: {
              ...base,
              ativo: true,
              ...(especialidades ? { especialidade: { in: especialidades } } : {}),
              ...(d.modalidade ? { modalidade: { in: [d.modalidade, "ambas"] } } : {}),
            },
            select: { id: true, nome: true, especialidade: true },
          });
        } else
          itens = await tx.sala.findMany({
            ...pagina,
            where: { ...base, ativa: true },
            select: { id: true, nome: true },
          });
        return { itens: itens.slice(0, 20), depois: itens.length > 20 ? itens[19].id : null };
      });
    },
  };
}
