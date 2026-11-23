import {
  temAprovacaoAvulsa,
  sincronizarCompensacaoAvulsa,
} from "../../financeiro/application/concluir-sessao/compensar-avulsa";
import {
  temAprovacaoMensal,
  sincronizarCompensacaoMensal,
} from "../../financeiro/application/concluir-sessao/compensar-mensalidade";
import { sincronizarPacoteAgenda } from "../../financeiro/application/pacotes-agenda";
import { travarRazao } from "../../financeiro/application/recebiveis";
import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import type { Prisma, PrismaClient } from "../../../shared/database/generated/prisma/client";
import {
  autorizar,
  carregarSujeito,
  type Solicitante,
} from "../../../shared/auth/policies/servidor";
import { filtroAlteracaoPrisma, filtroLeituraPrisma } from "../../../shared/auth/policies/filtros";
import { AcessoNegado } from "../../../shared/auth/policies/erros";
import { carregarChaveiro, type ChaveiroClinico } from "../../../shared/crypto/campos";
import { ErroAgenda } from "../domain/configuracao";
import { comandoSessaoSchema, validarTransicao, rotulosAcao } from "../domain/estados";
import { agendarNaTransacao } from "./sessoes";
import { liberarRecursos } from "./reservas";
import { traduzirErroReserva } from "../infrastructure/reservas-postgres";
import { registrarHistoricoPaciente } from "../../pacientes/application/registrar-historico";
const campos = {
  id: true,
  clinicaId: true,
  pacienteId: true,
  profissionalId: true,
  servicoId: true,
  salaId: true,
  ocupacaoId: true,
  inicio: true,
  fim: true,
  status: true,
  versao: true,
  modalidade: true,
  snapshot: true,
} as const;
const ausente = () =>
  new ErroAgenda(404, "SESSAO_INDISPONIVEL", "Sessão indisponível para este acesso.");
async function carregar(
  tx: Prisma.TransactionClient,
  ator: Solicitante,
  id: string,
  travar = false,
) {
  const escopo = await autorizar(tx, ator, "agenda", "alterar");
  await tx.$queryRaw`SELECT id FROM "Clinica" WHERE id=${ator.clinicaId}::uuid FOR SHARE`;
  const where = filtroAlteracaoPrisma(escopo, "agenda", { id }) as Prisma.SessaoWhereInput;
  let s = await tx.sessao.findFirst({ where, select: campos });
  if (!s) throw ausente();
  if (travar) {
    await tx.$queryRaw`SELECT id FROM "Sessao" WHERE id=${id}::uuid AND "clinicaId"=${ator.clinicaId}::uuid FOR UPDATE`;
    s = await tx.sessao.findFirst({ where, select: campos });
    if (!s) throw ausente();
  }
  const sujeito = await carregarSujeito(tx, ator);
  if (escopo.proprioProfissional) {
    const especialidade = (s.snapshot as Record<string, unknown>).especialidade;
    if (
      !sujeito.profissional?.especialidades.some((e) => e === especialidade) ||
      !sujeito.perfis.includes(especialidade === "psicologia" ? "psicologo" : "fisioterapeuta")
    )
      throw new AcessoNegado();
    const leitura = await autorizar(tx, ator, "pacienteAdministrativo", "ler");
    if (
      !(await tx.paciente.findFirst({
        where: filtroLeituraPrisma(leitura, "pacienteAdministrativo", {
          id: s.pacienteId,
        }) as Prisma.PacienteWhereInput,
        select: { id: true },
      }))
    )
      throw new AcessoNegado();
  }
  return { s, admin: sujeito.perfis.includes("admin") };
}
const resultadoSchema = z.strictObject({
  id: z.uuid(),
  versao: z.number().int().min(1),
  novaSessaoId: z.uuid().nullable(),
});
export type ResultadoOperacao = z.infer<typeof resultadoSchema>;
/** Compõe a operação e suas trilhas na transação da aplicação; não inicia nem confirma transação própria. */
export async function executarOperacaoNaTransacao(
  tx: Prisma.TransactionClient,
  ator: Solicitante,
  id: string,
  entrada: unknown,
  obterChaves: () => ChaveiroClinico = carregarChaveiro,
  reservasLiberadas?: ReadonlySet<string>,
): Promise<ResultadoOperacao> {
  z.uuid().parse(id);
  const d = comandoSessaoSchema.parse(entrada),
    hash = createHash("sha256")
      .update(JSON.stringify({ id, ...d }))
      .digest("hex");
  await autorizar(tx, ator, "agenda", "alterar");
  await travarRazao(tx, ator.clinicaId);
  await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(hashtextextended(${`mutacao-sessao:${ator.clinicaId}:${ator.id}:${d.chavePedido}`},0))`;
  const { s, admin } = await carregar(tx, ator, id, true);
  if (d.acao === "corrigir" && !admin) throw new AcessoNegado();
  const anterior = await tx.comandoSessao.findUnique({
    where: {
      clinicaId_atorId_chavePedido: {
        clinicaId: ator.clinicaId,
        atorId: ator.id,
        chavePedido: d.chavePedido,
      },
    },
  });
  if (anterior) {
    if (anterior.sessaoId !== id || anterior.pedidoHash !== hash)
      throw new ErroAgenda(
        409,
        "PEDIDO_DIVERGENTE",
        "Este envio já foi usado com outros dados. Recarregue a sessão.",
      );
    return resultadoSchema.parse(anterior.resultado);
  }
  if (s.versao !== d.versao)
    throw new ErroAgenda(
      409,
      "VERSAO_DESATUALIZADA",
      "A sessão foi alterada. Atualize os dados antes de salvar.",
    );
  validarTransicao(s, d, admin);
  const motivo = d.motivo ?? "Registro administrativo de confirmação ou comparecimento";
  const novo = d.acao === "remarcar" ? "remarcado" : d.status;
  const origem = await tx.origemFaturamentoSessao.findFirst({
    where: { sessaoId: s.id, clinicaId: ator.clinicaId },
    select: { sessaoId: true, tipo: true },
  });
  if (d.acao === "corrigir" && d.aprovacaoAvulsaId && origem?.tipo !== "avulsa")
    throw new ErroAgenda(
      409,
      "APROVACAO_AVULSA_DIVERGENTE",
      "A sessão não corresponde à aprovação avulsa conferida.",
    );
  if (
    origem?.tipo === "avulsa" &&
    novo !== s.status &&
    (d.acao !== "corrigir" ||
      !d.aprovacaoAvulsaId ||
      !(await temAprovacaoAvulsa(tx, ator, s, novo, d.aprovacaoAvulsaId)))
  )
    throw new ErroAgenda(
      409,
      "COMPENSACAO_FINANCEIRA_NECESSARIA",
      "Sessão com origem avulsa exige aprovação administrativa conferida para corrigir a cobertura mantendo a cobrança.",
    );
  const origemMensal = origem?.tipo === "mensalidade" ? origem : null;
  if (d.acao === "corrigir" && d.aprovacaoMensalId && !origemMensal)
    throw new ErroAgenda(
      409,
      "APROVACAO_MENSAL_DIVERGENTE",
      "A sessão não corresponde à aprovação mensal conferida.",
    );
  if (
    novo !== s.status &&
    origemMensal &&
    !(await temAprovacaoMensal(
      tx,
      ator,
      s,
      novo,
      d.acao === "corrigir" ? d.aprovacaoMensalId : undefined,
    ))
  )
    throw new ErroAgenda(
      409,
      "COMPENSACAO_FINANCEIRA_NECESSARIA",
      "A sessão possui mensalidade vinculada. É necessária aprovação administrativa para corrigir a cobertura mantendo a cobrança mensal.",
    );
  if (
    d.acao === "remarcar" &&
    !reservasLiberadas?.has(s.ocupacaoId) &&
    Date.parse(d.destino.inicio) === s.inicio.getTime() &&
    (d.destino.duracaoMin ?? (s.fim.getTime() - s.inicio.getTime()) / 60000) ===
      (s.fim.getTime() - s.inicio.getTime()) / 60000 &&
    (d.destino.salaId ?? s.salaId) === s.salaId
  )
    throw new ErroAgenda(400, "SEM_ALTERACAO", "Altere horário, duração ou sala para remarcar.");
  let novaSessaoId: string | null = null;
  if (novo === "cancelado" || novo === "remarcado") {
    const ocupacao = await tx.ocupacaoAgenda.findUniqueOrThrow({
      where: { id: s.ocupacaoId },
      select: { versao: true, ativa: true },
    });
    if (reservasLiberadas?.has(s.ocupacaoId)) {
      if (ocupacao.ativa)
        throw new ErroAgenda(409, "RESERVA_NAO_LIBERADA", "A liberação do lote não foi concluída.");
    } else
      await liberarRecursos(tx, ator, {
        id: s.ocupacaoId,
        versao: ocupacao.versao,
        motivo: `Sessão ${id}: ${novo}. Justificativa completa na trilha da sessão.`,
      });
  }
  if (d.acao === "remarcar") {
    if (s.modalidade === "online" && d.destino.salaId)
      throw new ErroAgenda(400, "SALA_INVALIDA", "Sessão online não reserva sala.");
    let linkTeleatendimento: string | undefined;
    if (s.modalidade === "online") {
      const cifra = await tx.sessao.findUniqueOrThrow({
        where: { id },
        select: { linkTeleatendimentoCifrado: true },
      });
      linkTeleatendimento = obterChaves().abrirLinkSessao(cifra.linkTeleatendimentoCifrado, {
        clinicaId: ator.clinicaId,
        recurso: "sessao",
        registroId: id,
        campo: "linkTeleatendimentoCifrado",
      });
    }
    const nova = await agendarNaTransacao(
      tx,
      ator,
      {
        chavePedido: randomUUID(),
        pacienteId: s.pacienteId,
        profissionalId: s.profissionalId,
        servicoId: s.servicoId,
        modalidade: s.modalidade,
        inicio: d.destino.inicio,
        duracaoMin: d.destino.duracaoMin ?? (s.fim.getTime() - s.inicio.getTime()) / 60000,
        ...(s.modalidade === "online"
          ? { linkTeleatendimento }
          : { salaId: d.destino.salaId ?? s.salaId }),
        ...(d.destino.motivoExcecao ? { motivoExcecao: d.destino.motivoExcecao } : {}),
      },
      obterChaves,
      id,
    );
    novaSessaoId = nova.id;
  }
  const versao = s.versao + 1;
  const n = await tx.sessao.updateMany({
    where: { id, clinicaId: ator.clinicaId, versao: s.versao },
    data: { status: novo, versao },
  });
  if (n.count !== 1)
    throw new ErroAgenda(409, "VERSAO_DESATUALIZADA", "A sessão foi alterada. Atualize os dados.");
  await sincronizarPacoteAgenda(tx, ator, id, novaSessaoId);
  const t = await tx.transicaoSessao.create({
    data: {
      clinicaId: ator.clinicaId,
      sessaoId: id,
      atorId: ator.id,
      anterior: s.status,
      atual: novo,
      versao,
      correcao: d.acao === "corrigir",
      motivo,
    },
  });
  const codigo = {
    agendado: "sessao_agendada",
    confirmado: "sessao_confirmada",
    compareceu: "sessao_concluida",
    faltou: "sessao_faltou",
    cancelado: "sessao_cancelada",
    remarcado: "sessao_remarcada",
  }[novo];
  await registrarHistoricoPaciente(tx, {
    clinicaId: ator.clinicaId,
    pacienteId: s.pacienteId,
    profissionalId: s.profissionalId,
    origem: "agenda",
    codigo,
    referenciaId: id,
    eventoOrigemId: t.id,
    ocorridoEm: t.ocorridoEm.toISOString(),
  });
  const conclusao = await tx.outboxSessao.findUnique({
    where: { chaveNegocio: `conclusao:${id}` },
    select: { id: true },
  });
  if (novo === "compareceu" && !conclusao)
    await tx.outboxSessao.create({
      data: {
        clinicaId: ator.clinicaId,
        sessaoId: id,
        tipo: "sessao_concluida",
        versaoSessao: versao,
        chaveNegocio: `conclusao:${id}`,
        payload: { sessaoId: id, versao, anterior: s.status, atual: novo },
      },
    });
  else if (d.acao === "corrigir" && conclusao)
    await tx.outboxSessao.create({
      data: {
        clinicaId: ator.clinicaId,
        sessaoId: id,
        tipo: "conclusao_corrigida",
        versaoSessao: versao,
        chaveNegocio: `correcao:${id}:${versao}`,
        payload: { sessaoId: id, versao, anterior: s.status, atual: novo },
      },
    });
  await sincronizarCompensacaoMensal(tx, ator, id, t.id);
  await sincronizarCompensacaoAvulsa(tx, ator, id, t.id);
  const resultado = { id, versao, novaSessaoId };
  await tx.comandoSessao.create({
    data: {
      clinicaId: ator.clinicaId,
      sessaoId: id,
      atorId: ator.id,
      chavePedido: d.chavePedido,
      pedidoHash: hash,
      resultado,
    },
  });
  return resultado;
}
export function criarOperacoesSessao(
  banco: PrismaClient,
  obterChaves: () => ChaveiroClinico = carregarChaveiro,
) {
  return {
    async consultar(ator: Solicitante, id: string) {
      z.uuid().parse(id);
      return banco.$transaction(async (tx) => {
        const { s, admin } = await carregar(tx, ator, id);
        const acoes: {
          acao: "alterar_status" | "corrigir" | "remarcar";
          status?: string;
          rotulo: string;
        }[] = [];
        const possivel = (acao: string, status?: string) => {
          try {
            validarTransicao(s, { acao, status, motivo: "Motivo administrativo informado" }, admin);
            return true;
          } catch (e) {
            if (e instanceof ErroAgenda) return false;
            throw e;
          }
        };
        for (const status of Object.keys(rotulosAcao) as (keyof typeof rotulosAcao)[]) {
          if (possivel("alterar_status", status))
            acoes.push({ acao: "alterar_status", status, rotulo: rotulosAcao[status] });
          if (possivel("corrigir", status))
            acoes.push({ acao: "corrigir", status, rotulo: `Corrigir: ${rotulosAcao[status]}` });
        }
        if (possivel("remarcar"))
          acoes.push({ acao: "remarcar", rotulo: "Remarcar horário ou sala" });
        const sala = s.salaId
          ? await tx.sala.findFirst({
              where: { id: s.salaId, clinicaId: ator.clinicaId },
              select: { nome: true },
            })
          : null;
        const clinica = await tx.clinica.findUniqueOrThrow({
          where: { id: ator.clinicaId },
          select: { fusoHorario: true },
        });
        const ocorrencia = await tx.ocorrenciaSerie.findUnique({
          where: { sessaoId: s.id },
          select: { serieId: true, identidadeOriginal: true },
        });
        return {
          serie: ocorrencia
            ? { id: ocorrencia.serieId, identidadeOriginal: ocorrencia.identidadeOriginal }
            : null,
          id: s.id,
          versao: s.versao,
          status: s.status,
          inicio: s.inicio.toISOString(),
          fim: s.fim.toISOString(),
          salaId: s.salaId,
          salaNome: sala?.nome ?? null,
          modalidade: s.modalidade,
          duracaoMin: (s.fim.getTime() - s.inicio.getTime()) / 60000,
          fusoHorario: clinica.fusoHorario,
          acoes,
          admin,
        };
      });
    },
    async executar(ator: Solicitante, id: string, entrada: unknown): Promise<ResultadoOperacao> {
      z.uuid().parse(id);
      const dados = comandoSessaoSchema.parse(entrada);
      try {
        return await banco.$transaction(
          (tx) => executarOperacaoNaTransacao(tx, ator, id, dados, obterChaves),
          { timeout: 15000 },
        );
      } catch (e) {
        return traduzirErroReserva(e);
      }
    },
  };
}
export type DetalheOperacao = Awaited<
  ReturnType<ReturnType<typeof criarOperacoesSessao>["consultar"]>
>;
