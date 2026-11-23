import { createHash, randomUUID } from "node:crypto";
import type {
  Prisma,
  PrismaClient,
  ProcessamentoConclusaoSessao,
} from "../../../../shared/database/generated/prisma/client";
import { autorizar, type Solicitante } from "../../../../shared/auth/policies/servidor";
import { AcessoNegado } from "../../../../shared/auth/policies/erros";
import { travarRazao } from "../recebiveis";
import { AuditoriaFinanceiraIndisponivel } from "../precos";
import { prepararConclusaoFinanceiraNaTransacao } from "./preparar";
import { vincularMensalidadeNaTransacao } from "./vincular-mensalidade";
import { emitirAvulsaNaTransacao } from "./emitir-avulsa";
import { emitirAutomacaoAvulsaNaTransacao } from "../automacao-avulsas/executar";
import {
  consumirConclusaoSchema,
  type CodigoProcessamentoConclusao,
} from "../../domain/concluir-sessao/consumidor";
import { ConflitoFaturamentoSessao } from "../../domain/concluir-sessao/decisao";
import { planejarNovaTentativa } from "../../domain/mensalidades/worker";
import { sqlStateFinanceiro } from "../../infrastructure/erros-postgres";
type Tx = Prisma.TransactionClient;
type Tentativa = { eventoId: string; versao: number; pedidoHash: string };
export type ResultadoConsumoConclusao =
  | { tipo: "ocioso" | "falha_superada" }
  | {
      tipo: "processado" | "adiado" | "falha";
      eventoId: string;
      estado: string;
      resultado: string | null;
      referenciaId: string | null;
      codigo: string | null;
      tentarApos: string | null;
      reutilizado: boolean;
    };
export async function permitirConsumidorConclusoes(tx: Tx, ator: Solicitante) {
  await autorizar(tx, ator, "financeiro", "alterar");
  await travarRazao(tx, ator.clinicaId);
  await autorizar(tx, ator, "financeiro", "alterar");
}
function resposta(
  p: ProcessamentoConclusaoSessao,
  reutilizado = false,
  tipo: "processado" | "adiado" | "falha" = "processado",
): ResultadoConsumoConclusao {
  return {
    tipo,
    eventoId: p.eventoId,
    estado: p.estado,
    resultado: p.resultado,
    referenciaId: p.referenciaId,
    codigo: p.codigo,
    tentarApos: p.tentarApos?.toISOString() ?? null,
    reutilizado,
  };
}
async function registrar(
  tx: Tx,
  ator: Solicitante,
  t: Tentativa,
  d: {
    estado: "concluido" | "pendente" | "falha";
    resultado?: string;
    referenciaId?: string | null;
    codigo?: CodigoProcessamentoConclusao;
  },
) {
  const evento = await tx.outboxSessao.findFirst({
    where: { id: t.eventoId, clinicaId: ator.clinicaId },
    select: { sessaoId: true },
  });
  if (!evento) throw new AcessoNegado();
  await tx.$queryRaw`SELECT id FROM "Sessao" WHERE id=${evento.sessaoId}::uuid AND "clinicaId"=${ator.clinicaId}::uuid FOR SHARE`;
  const s = await tx.sessao.findFirst({
    where: { id: evento.sessaoId, clinicaId: ator.clinicaId },
    select: { versao: true, status: true },
  });
  if (!s) throw new AcessoNegado();
  const anterior = await tx.processamentoConclusaoSessao.findUnique({
    where: { eventoId: t.eventoId },
  });
  if ((anterior?.versao ?? 0) !== t.versao) return { tipo: "falha_superada" } as const;
  const atualizadoEm = new Date(),
    tentativaId = randomUUID();
  const plano =
    d.estado === "concluido"
      ? { tentativasSemConclusao: 0, tentarApos: null }
      : (() => {
          const p = planejarNovaTentativa(anterior?.tentativasSemConclusao ?? 0, atualizadoEm);
          return { tentativasSemConclusao: p.falhasConsecutivas, tentarApos: p.tentarApos };
        })();
  const dados = {
    clinicaId: ator.clinicaId,
    sessaoId: evento.sessaoId,
    atorId: ator.id,
    tentativaId,
    pedidoHash: t.pedidoHash,
    versao: t.versao + 1,
    estado: d.estado,
    resultado: d.resultado ?? null,
    referenciaId: d.referenciaId ?? null,
    codigo: d.codigo ?? null,
    ...plano,
    versaoSessao: s.versao,
    statusSessao: s.status,
    atualizadoEm,
  };
  const p = anterior
    ? await tx.processamentoConclusaoSessao.update({ where: { eventoId: t.eventoId }, data: dados })
    : await tx.processamentoConclusaoSessao.create({ data: { eventoId: t.eventoId, ...dados } });
  try {
    await tx.eventoFinanceiro.create({
      data: {
        clinicaId: ator.clinicaId,
        atorId: ator.id,
        recurso: "processamento_sessao",
        registroId: t.eventoId,
        acao: "aplicar",
        correlacaoId: tentativaId,
      },
    });
  } catch {
    throw new AuditoriaFinanceiraIndisponivel();
  }
  return resposta(p, false, d.estado === "falha" ? "falha" : "processado");
}
async function processar(
  tx: Tx,
  ator: Solicitante,
  entrada: unknown,
  aoIniciar?: (t: Tentativa) => void,
): Promise<ResultadoConsumoConclusao> {
  const d = consumirConclusaoSchema.parse(entrada),
    pedidoHash = createHash("sha256").update(JSON.stringify(d)).digest("hex");
  await permitirConsumidorConclusoes(tx, ator);
  const evento = await tx.outboxSessao.findFirst({
    where: { id: d.eventoId, clinicaId: ator.clinicaId },
    select: { id: true, sessaoId: true, tipo: true, versaoSessao: true },
  });
  if (
    !evento ||
    !(await tx.sessao.findFirst({
      where: { id: evento.sessaoId, clinicaId: ator.clinicaId },
      select: { id: true },
    }))
  )
    throw new AcessoNegado();
  const anterior = await tx.processamentoConclusaoSessao.findUnique({
    where: { eventoId: d.eventoId },
  });
  if (anterior?.estado === "concluido") {
    if (anterior.pedidoHash !== pedidoHash)
      throw new ConflitoFaturamentoSessao("Evento já confirmado com outra resolução financeira.");
    return resposta(anterior, true);
  }
  if (
    anterior?.pedidoHash === pedidoHash &&
    anterior.tentarApos &&
    anterior.tentarApos > new Date()
  )
    return resposta(anterior, true, "adiado");
  const t = { eventoId: evento.id, versao: anterior?.versao ?? 0, pedidoHash };
  aoIniciar?.(t);
  let p = await prepararConclusaoFinanceiraNaTransacao(tx, ator, evento.id);
  if (p.tipo !== "evento_superado" && d.resolucao.tipo === "emitir_avulsa") {
    if (!["verificar_outras_coberturas", "coberto_por_avulsa"].includes(p.tipo))
      throw new ConflitoFaturamentoSessao(
        "Emissão explícita não corresponde à cobertura atual do evento.",
      );
    await emitirAvulsaNaTransacao(tx, ator, d.resolucao.pedido);
    p = await prepararConclusaoFinanceiraNaTransacao(tx, ator, evento.id);
  } else if (
    (d.resolucao.tipo === "mensalidade" ||
      (d.resolucao.tipo === "automacao_avulsa" && d.resolucao.resolverMensalidades)) &&
    p.tipo === "verificar_outras_coberturas" &&
    p.mensalidadePrevista &&
    !p.origemFaturamento
  ) {
    const [manual] = await tx.$queryRaw<
      { existe: boolean }[]
    >`SELECT manual_pendente_conclusao(${evento.sessaoId}::uuid,${ator.clinicaId}::uuid) AS existe`;
    if (manual.existe)
      throw new ConflitoFaturamentoSessao(
        "Cobrança manual pendente no contexto exige conciliação antes de vincular mensalidade.",
      );
    await vincularMensalidadeNaTransacao(tx, ator, { eventoId: evento.id });
    p = await prepararConclusaoFinanceiraNaTransacao(tx, ator, evento.id);
  }
  if (
    d.resolucao.tipo === "automacao_avulsa" &&
    p.tipo === "verificar_outras_coberturas" &&
    !p.mensalidadePrevista &&
    !p.origemFaturamento &&
    !p.competenciaRegistrada
  ) {
    await emitirAutomacaoAvulsaNaTransacao(tx, ator, evento.id);
    p = await prepararConclusaoFinanceiraNaTransacao(tx, ator, evento.id);
    if (p.tipo !== "coberto_por_avulsa")
      throw new ConflitoFaturamentoSessao("Emissão automática sem origem avulsa confirmável.");
  }
  let resultado: string | null = null,
    referenciaId: string | null = null;
  if (p.tipo === "evento_superado") resultado = p.tipo;
  if (p.tipo === "coberto_por_pacote") {
    resultado = p.tipo;
    referenciaId = p.consumoId;
  }
  if (p.tipo === "coberto_por_mensalidade") {
    resultado = p.tipo;
    referenciaId = p.origemFaturamento!.competenciaMensalidadeId;
  }
  if (p.tipo === "coberto_por_avulsa") {
    resultado = p.tipo;
    referenciaId = p.origemFaturamento!.cobrancaId;
  }
  if (p.tipo === "compensacao_mensal_registrada") {
    resultado = p.tipo;
    referenciaId = p.compensacaoMensal.id;
  }
  if (p.tipo === "compensacao_avulsa_registrada") {
    resultado = p.tipo;
    referenciaId = p.compensacaoAvulsa.id;
  }
  if (p.tipo === "compensacao_necessaria") {
    const [devolucao] = await tx.$queryRaw<
      { id: string }[]
    >`SELECT m.id FROM "OrigemFaturamentoSessao" o JOIN "AjustePacote" a ON a."consumoId"=o."consumoId" JOIN "MovimentoPacote" m ON m."ajusteId"=a.id JOIN "TransicaoSessao" tr ON tr."sessaoId"=o."sessaoId" AND tr.versao=${evento.versaoSessao} WHERE o."sessaoId"=${evento.sessaoId}::uuid AND o."clinicaId"=${ator.clinicaId}::uuid AND o.tipo='pacote' AND m."clinicaId"=o."clinicaId" AND m."sessaoId"=o."sessaoId" AND m."pacoteId"=o."pacoteId" AND m.tipo='devolucao' AND a."clinicaId"=o."clinicaId" AND a."versaoSessao"+1=${evento.versaoSessao} AND a.destino=tr.atual AND tr.anterior='compareceu' AND tr.correcao AND tr."clinicaId"=o."clinicaId"`;
    if (devolucao) {
      resultado = "compensacao_pacote_registrada";
      referenciaId = devolucao.id;
    }
  }
  return registrar(
    tx,
    ator,
    t,
    resultado
      ? { estado: "concluido", resultado, referenciaId }
      : {
          estado: "pendente",
          codigo:
            p.tipo === "compensacao_necessaria" ? "compensacao_pendente" : "cobertura_pendente",
        },
  );
}
export async function consumirConclusaoNaTransacao(tx: Tx, ator: Solicitante, entrada: unknown) {
  return processar(tx, ator, entrada);
}
function codigoSeguro(e: unknown): CodigoProcessamentoConclusao {
  if (e instanceof AuditoriaFinanceiraIndisponivel) return "auditoria_indisponivel";
  if (
    e instanceof ConflitoFaturamentoSessao ||
    e instanceof AcessoNegado ||
    sqlStateFinanceiro(e) === "P0001"
  )
    return "contexto_divergente";
  if (["40001", "40P01", "55P03"].includes(sqlStateFinanceiro(e) ?? "")) return "concorrencia";
  return "operacao_indisponivel";
}
export async function executarConsumoConclusao(
  banco: PrismaClient,
  ator: Solicitante,
  selecionar: (tx: Tx) => Promise<unknown | null>,
): Promise<ResultadoConsumoConclusao> {
  let tentativa: Tentativa | undefined;
  try {
    return await banco.$transaction(
      async (tx) => {
        await permitirConsumidorConclusoes(tx, ator);
        const d = await selecionar(tx);
        return d
          ? processar(tx, ator, d, (t) => {
              tentativa = t;
            })
          : { tipo: "ocioso" };
      },
      { timeout: 30000 },
    );
  } catch (e) {
    if (!tentativa) throw e;
    const falhou = tentativa,
      codigo = codigoSeguro(e);
    return banco.$transaction(
      async (tx) => {
        await permitirConsumidorConclusoes(tx, ator);
        const atual = await tx.processamentoConclusaoSessao.findUnique({
          where: { eventoId: falhou.eventoId },
        });
        if ((atual?.versao ?? 0) !== falhou.versao) return { tipo: "falha_superada" };
        return registrar(tx, ator, falhou, { estado: "falha", codigo });
      },
      { timeout: 15000 },
    );
  }
}
export function criarConsumidorConclusoes(banco: PrismaClient) {
  return (ator: Solicitante, entrada: unknown) => {
    const d = consumirConclusaoSchema.parse(entrada);
    return executarConsumoConclusao(banco, ator, async () => d);
  };
}
