import { prepararConclusaoFinanceiraNaTransacao } from "./concluir-sessao/preparar";
import { vincularAvulsaNaTransacao } from "./concluir-sessao/vincular-avulsa";
import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import type {
  PrismaClient,
  Prisma,
  Cobranca,
} from "../../../shared/database/generated/prisma/client";
import { autorizar, type Solicitante } from "../../../shared/auth/policies/servidor";
import { AcessoNegado } from "../../../shared/auth/policies/erros";
import { criarCobrancaSchema, ConflitoCobranca } from "../domain/comandos-cobrancas";
import { calcularTotalCobranca, dataFinanceiraNoFuso } from "../domain/cobrancas";
import { aplicarSnapshotNaTransacao, AuditoriaFinanceiraIndisponivel } from "./precos";
import { sqlStateFinanceiro } from "../infrastructure/erros-postgres";
import { consultarSaldos, travarRazao } from "./recebiveis";
type Tx = Prisma.TransactionClient;
async function projetar(tx: Tx, ator: Solicitante, linhas: Cobranca[]) {
  const { saldos, hoje } = await consultarSaldos(tx, ator, linhas);
  const pacientes = await tx.paciente.findMany({
    where: { clinicaId: ator.clinicaId, id: { in: linhas.map((c) => c.pacienteId) } },
    select: { id: true, nome: true, nomeSocial: true },
  });
  const responsaveis = await tx.responsavelPaciente.findMany({
    where: { id: { in: linhas.flatMap((c) => (c.responsavelId ? [c.responsavelId] : [])) } },
    select: { id: true, nome: true },
  });
  return linhas.map((c) => ({
    ...meta(c),
    pacienteNome: pacientes.find((p) => p.id === c.pacienteId)?.nome ?? "Paciente",
    pagadorNome: c.responsavelId
      ? (responsaveis.find((r) => r.id === c.responsavelId)?.nome ?? "Responsável")
      : (pacientes.find((p) => p.id === c.pacienteId)?.nome ?? "Paciente"),
    ...saldos.get(c.id)!,
    dataReferencia: hoje,
  }));
}
function meta(c: Cobranca) {
  return {
    id: c.id,
    pacienteId: c.pacienteId,
    pagador: c.responsavelId
      ? { tipo: "responsavel" as const, responsavelId: c.responsavelId }
      : { tipo: "paciente" as const, pacienteId: c.pacienteId },
    vencimento: c.vencimento.toISOString().slice(0, 10),
    brutoCentavos: c.brutoCentavos,
    descontoCentavos: c.descontoCentavos,
    liquidoCentavos: c.liquidoCentavos,
    motivoDesconto: c.motivoDesconto,
    criadoEm: c.criadoEm.toISOString(),
  };
}
export async function contextoPaciente(
  tx: Tx,
  ator: Solicitante,
  pacienteId: string,
  responsavelId: string | null,
) {
  await tx.$queryRaw`SELECT id FROM "Paciente" WHERE id=${pacienteId}::uuid AND "clinicaId"=${ator.clinicaId}::uuid FOR SHARE`;
  const paciente = await tx.paciente.findFirst({
    where: { id: pacienteId, clinicaId: ator.clinicaId, situacao: "ativo", arquivadoEm: null },
    select: { id: true },
  });
  if (!paciente) throw new AcessoNegado();
  if (responsavelId) {
    await tx.$queryRaw`SELECT id FROM "ResponsavelPaciente" WHERE id=${responsavelId}::uuid AND "pacienteId"=${pacienteId}::uuid FOR SHARE`;
    const r = await tx.responsavelPaciente.findFirst({
      where: { id: responsavelId, pacienteId, ativo: true },
      select: { verificadoEm: true, validadeAte: true },
    });
    const c = await tx.clinica.findUniqueOrThrow({
      where: { id: ator.clinicaId },
      select: { fusoHorario: true },
    });
    const hoje = dataFinanceiraNoFuso(new Date(), c.fusoHorario);
    if (
      !r ||
      r.verificadoEm.toISOString().slice(0, 10) > hoje ||
      (r.validadeAte && r.validadeAte.toISOString().slice(0, 10) < hoje)
    )
      throw new AcessoNegado();
  }
}
export async function contextoServico(
  tx: Tx,
  ator: Solicitante,
  servicoId: string,
  profissionalId: string,
) {
  await tx.$queryRaw`SELECT id FROM "Servico" WHERE id=${servicoId}::uuid AND "clinicaId"=${ator.clinicaId}::uuid FOR SHARE`;
  await tx.$queryRaw`SELECT id FROM "Profissional" WHERE id=${profissionalId}::uuid AND "clinicaId"=${ator.clinicaId}::uuid FOR SHARE`;
  const s = await tx.servico.findFirst({
    where: { id: servicoId, clinicaId: ator.clinicaId, ativo: true },
    select: { especialidade: true },
  });
  if (!s) throw new AcessoNegado();
  const especialidade = z.enum(["psicologia", "fisioterapia"]).parse(s.especialidade);
  if (
    !(await tx.profissional.findFirst({
      where: {
        id: profissionalId,
        clinicaId: ator.clinicaId,
        ativo: true,
        habilitacoes: {
          some: {
            ativo: true,
            especialidade,
            conselho: especialidade === "psicologia" ? "CRP" : "CREFITO",
          },
        },
      },
      select: { id: true },
    }))
  )
    throw new AcessoNegado();
}
/** Emissão manual compartilhável: mantém snapshot, itens e auditoria no mesmo commit. */
export async function criarCobrancaNaTransacao(
  tx: Tx,
  ator: Solicitante,
  entrada: unknown,
  composicao: { aguardarOrigemSessao?: boolean } = {},
) {
  const d = criarCobrancaSchema.parse(entrada),
    pedidoHash = createHash("sha256").update(JSON.stringify(d)).digest("hex");
  await autorizar(tx, ator, "financeiro", "criar");
  await travarRazao(tx, ator.clinicaId);
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`cobranca:${ator.clinicaId}:${ator.id}:${d.chavePedido}`},0))`;
  await autorizar(tx, ator, "financeiro", "criar");
  const existente = await tx.cobranca.findFirst({
    where: { clinicaId: ator.clinicaId, autorId: ator.id, chavePedido: d.chavePedido },
  });
  if (existente) {
    if (existente.pedidoHash !== pedidoHash)
      throw new ConflitoCobranca(
        "PEDIDO_DIVERGENTE",
        "Solicitação já utilizada com outros dados. Consulte a cobrança original.",
      );
    return { ...meta(existente), reutilizado: true };
  }
  if (
    !d.vinculoSessao &&
    !composicao.aguardarOrigemSessao &&
    (await tx.politicaFaturamentoClinica.findUnique({
      where: { clinicaId: ator.clinicaId },
      select: { clinicaId: true },
    }))
  )
    throw new ConflitoCobranca(
      "CONTEXTO",
      "A proteção global exige vínculo explícito com uma sessão concluída. Confira a sessão antes de emitir.",
    );
  if (d.vinculoSessao) {
    const p = await prepararConclusaoFinanceiraNaTransacao(tx, ator, d.vinculoSessao.eventoId);
    if (
      p.tipo !== "verificar_outras_coberturas" ||
      p.origemFaturamento ||
      p.mensalidadePrevista ||
      p.competenciaRegistrada
    )
      throw new ConflitoCobranca(
        "CONTEXTO",
        "Sessão já coberta ou indisponível para nova cobrança avulsa.",
      );
    const s = await tx.sessao.findFirstOrThrow({
      where: { id: p.sessaoId, clinicaId: ator.clinicaId },
      select: {
        pacienteId: true,
        profissionalId: true,
        servicoId: true,
        inicio: true,
        versao: true,
      },
    });
    const item = d.itens[0];
    if (
      s.pacienteId !== d.pacienteId ||
      s.servicoId !== item.servicoId ||
      s.profissionalId !== item.profissionalId ||
      s.inicio.toISOString() !== item.instante ||
      s.versao !== d.vinculoSessao.versaoSessao
    )
      throw new ConflitoCobranca(
        "CONTEXTO",
        "Paciente, serviço, profissional, horário ou revisão diverge da sessão conferida.",
      );
  }
  const responsavelId = d.pagador.tipo === "responsavel" ? d.pagador.responsavelId : null;
  await contextoPaciente(tx, ator, d.pacienteId, responsavelId);
  const itens: { snapshotPrecoId: string; valorCentavos: number }[] = [];
  // Sequencial: uma conexão transacional, sem queries simultâneas nem seleção de preço no cliente.
  for (const item of d.itens) {
    await contextoServico(tx, ator, item.servicoId, item.profissionalId);
    const s = await aplicarSnapshotNaTransacao(tx, ator, {
      servicoId: item.servicoId,
      profissionalId: item.profissionalId,
      instante: item.instante,
      chavePedido: randomUUID(),
    });
    const conteudo = z
      .object({ regraPrecoId: z.uuid(), valorCentavos: z.number().int() })
      .parse(s.conteudo);
    if (conteudo.regraPrecoId !== item.regraConferidaId)
      throw new ConflitoCobranca(
        "PRECO_ALTERADO",
        "O preço vigente difere da regra conferida. Simule e confira novamente antes de emitir.",
      );
    itens.push({ snapshotPrecoId: s.id, valorCentavos: conteudo.valorCentavos });
  }
  let total: ReturnType<typeof calcularTotalCobranca>;
  try {
    total = calcularTotalCobranca({
      pacienteId: d.pacienteId,
      pagador: d.pagador,
      vencimento: d.vencimento,
      itens,
      descontoCentavos: d.desconto?.valorCentavos ?? 0,
    });
  } catch {
    throw new ConflitoCobranca("VALORES", "Confira o desconto e o limite do total da cobrança.");
  }
  await autorizar(tx, ator, "financeiro", "criar");
  const c = await tx.cobranca.create({
    data: {
      clinicaId: ator.clinicaId,
      pacienteId: d.pacienteId,
      responsavelId,
      autorId: ator.id,
      chavePedido: d.chavePedido,
      pedidoHash,
      vencimento: new Date(`${d.vencimento}T00:00:00Z`),
      ...total,
      motivoDesconto: d.desconto?.motivo ?? null,
    },
  });
  await tx.itemCobranca.createMany({
    data: itens.map((item, ordem) => ({ ...item, ordem, cobrancaId: c.id })),
  });
  try {
    await tx.eventoFinanceiro.create({
      data: {
        clinicaId: ator.clinicaId,
        atorId: ator.id,
        recurso: "cobranca",
        registroId: c.id,
        acao: "criar",
        correlacaoId: d.chavePedido,
      },
    });
  } catch {
    throw new AuditoriaFinanceiraIndisponivel();
  }
  if (d.vinculoSessao) {
    const item = await tx.itemCobranca.findFirstOrThrow({
      where: { cobrancaId: c.id },
      select: { id: true },
    });
    await vincularAvulsaNaTransacao(tx, ator, {
      eventoId: d.vinculoSessao.eventoId,
      versaoSessao: d.vinculoSessao.versaoSessao,
      chavePedido: d.chavePedido,
      itemCobrancaId: item.id,
      motivo: "cobranca_manual_correspondente",
      confirmarVinculo: true,
    });
  }
  return { ...meta(c), reutilizado: false };
}
export function criarGestaoCobrancas(banco: PrismaClient) {
  return {
    async criar(ator: Solicitante, entrada: unknown) {
      const d = criarCobrancaSchema.parse(entrada);
      try {
        return await banco.$transaction((tx) => criarCobrancaNaTransacao(tx, ator, d), {
          timeout: 20000,
        });
      } catch (e) {
        if (["23505", "40001", "40P01"].includes(sqlStateFinanceiro(e) ?? ""))
          throw new ConflitoCobranca(
            "CONTEXTO",
            "A operação encontrou concorrência. Consulte a lista antes de reenviar.",
          );
        throw e;
      }
    },
    async cancelar(ator: Solicitante, entrada: unknown) {
      const d = z
          .strictObject({
            id: z.uuid(),
            chavePedido: z.uuid(),
            motivo: z.enum(["erro_emissao", "solicitacao_paciente", "desistencia"]),
          })
          .parse(entrada),
        pedidoHash = createHash("sha256").update(JSON.stringify(d)).digest("hex");
      return banco.$transaction(async (tx) => {
        await autorizar(tx, ator, "financeiro", "alterar");
        await travarRazao(tx, ator.clinicaId);
        await autorizar(tx, ator, "financeiro", "alterar");
        const existente = await tx.cancelamentoCobranca.findFirst({
          where: { clinicaId: ator.clinicaId, autorId: ator.id, chavePedido: d.chavePedido },
        });
        if (existente) {
          if (existente.pedidoHash !== pedidoHash)
            throw new ConflitoCobranca(
              "PEDIDO_DIVERGENTE",
              "Solicitação já utilizada com outros dados.",
            );
          return { id: d.id, reutilizado: true };
        }
        const c = await tx.cobranca.findFirst({ where: { id: d.id, clinicaId: ator.clinicaId } });
        if (!c) throw new AcessoNegado();
        const p = (await projetar(tx, ator, [c]))[0];
        if (p.estado === "cancelado" || p.recebidoCentavos > 0)
          throw new ConflitoCobranca(
            "CONTEXTO",
            "A cobrança já foi cancelada ou possui recebimentos ativos. Consulte os valores atuais.",
          );
        const origem = await tx.origemFaturamentoSessao.findFirst({
          where: {
            clinicaId: ator.clinicaId,
            cobrancaId: c.id,
            tipo: { in: ["mensalidade", "avulsa"] },
          },
          select: { tipo: true },
        });
        if (origem)
          throw new ConflitoCobranca(
            "CONTEXTO",
            origem.tipo === "mensalidade"
              ? "Mensalidade vinculada a sessão exige compensação financeira antes do cancelamento."
              : "Cobrança avulsa vinculada a sessão exige compensação financeira antes do cancelamento.",
          );
        await tx.cancelamentoCobranca.create({
          data: {
            cobrancaId: c.id,
            clinicaId: ator.clinicaId,
            autorId: ator.id,
            chavePedido: d.chavePedido,
            pedidoHash,
            motivo: d.motivo,
          },
        });
        try {
          await tx.eventoFinanceiro.create({
            data: {
              clinicaId: ator.clinicaId,
              atorId: ator.id,
              recurso: "cobranca",
              registroId: c.id,
              acao: "cancelar",
              correlacaoId: d.chavePedido,
            },
          });
        } catch {
          throw new AuditoriaFinanceiraIndisponivel();
        }
        return { id: c.id, reutilizado: false };
      });
    },
    async obter(ator: Solicitante, entrada: unknown) {
      const { id } = z.strictObject({ id: z.uuid() }).parse(entrada);
      return banco.$transaction(async (tx) => {
        await autorizar(tx, ator, "financeiro", "ler");
        const c = await tx.cobranca.findFirst({ where: { id, clinicaId: ator.clinicaId } });
        if (!c) throw new AcessoNegado();
        const itens = await tx.itemCobranca.findMany({
          where: { cobrancaId: c.id },
          orderBy: { ordem: "asc" },
          select: {
            id: true,
            snapshotPrecoId: true,
            competenciaMensalidadeId: true,
            ordem: true,
            valorCentavos: true,
            quantidade: true,
          },
        });
        const snapshots = await tx.snapshotPreco.findMany({
          where: {
            id: { in: itens.flatMap((i) => (i.snapshotPrecoId ? [i.snapshotPrecoId] : [])) },
            clinicaId: ator.clinicaId,
          },
          select: { id: true, servicoId: true, profissionalId: true, conteudo: true },
        });
        const competencias = await tx.competenciaMensalidade.findMany({
          where: {
            clinicaId: ator.clinicaId,
            id: {
              in: itens.flatMap((i) =>
                i.competenciaMensalidadeId ? [i.competenciaMensalidadeId] : [],
              ),
            },
          },
          select: { id: true, contratoId: true, competencia: true },
        });
        const contratos = await tx.contratoMensalidade.findMany({
          where: { clinicaId: ator.clinicaId, id: { in: competencias.map((m) => m.contratoId) } },
          select: { id: true, servicoId: true, profissionalId: true },
        });
        const servicos = await tx.servico.findMany({
          where: {
            clinicaId: ator.clinicaId,
            id: { in: [...snapshots, ...contratos].map((s) => s.servicoId) },
          },
          select: { id: true, nome: true },
        });
        const profissionais = await tx.profissional.findMany({
          where: {
            clinicaId: ator.clinicaId,
            id: { in: [...snapshots, ...contratos].map((s) => s.profissionalId) },
          },
          select: { id: true, nome: true },
        });
        return {
          ...(await projetar(tx, ator, [c]))[0],
          itens: itens.map((i) => {
            const m = competencias.find((m) => m.id === i.competenciaMensalidadeId);
            const snapshot = snapshots.find((s) => s.id === i.snapshotPrecoId);
            const s = snapshot ?? contratos.find((c) => c.id === m?.contratoId);
            if (!s) throw new Error("Origem financeira indisponível.");
            return {
              ...i,
              servicoNome: servicos.find((v) => v.id === s.servicoId)?.nome ?? "Serviço",
              competencia: m?.competencia ?? null,
              instante: snapshot
                ? z.object({ instante: z.iso.datetime({ offset: true }) }).parse(snapshot.conteudo)
                    .instante
                : null,
              profissionalNome:
                profissionais.find((v) => v.id === s.profissionalId)?.nome ?? "Profissional",
            };
          }),
        };
      });
    },
    async listar(ator: Solicitante, entrada: unknown) {
      const d = z
        .strictObject({ pacienteId: z.uuid().optional(), depois: z.uuid().optional() })
        .parse(entrada);
      return banco.$transaction(async (tx) => {
        await autorizar(tx, ator, "financeiro", "listar");
        const where = {
          clinicaId: ator.clinicaId,
          ...(d.pacienteId ? { pacienteId: d.pacienteId } : {}),
        };
        let cursor: Cobranca | null = null;
        if (d.depois) {
          cursor = await tx.cobranca.findFirst({ where: { ...where, id: d.depois } });
          if (!cursor) throw new AcessoNegado();
        }
        const linhas = await tx.cobranca.findMany({
          where: {
            ...where,
            ...(cursor
              ? {
                  OR: [
                    { vencimento: { gt: cursor.vencimento } },
                    { vencimento: cursor.vencimento, id: { gt: cursor.id } },
                  ],
                }
              : {}),
          },
          orderBy: [{ vencimento: "asc" }, { id: "asc" }],
          take: 21,
        });
        return {
          itens: await projetar(tx, ator, linhas.slice(0, 20)),
          proximo: linhas.length > 20 ? linhas[19].id : null,
        };
      });
    },
  };
}

export type ListaCobrancas = Awaited<ReturnType<ReturnType<typeof criarGestaoCobrancas>["listar"]>>;
export type DetalheCobranca = Awaited<ReturnType<ReturnType<typeof criarGestaoCobrancas>["obter"]>>;
