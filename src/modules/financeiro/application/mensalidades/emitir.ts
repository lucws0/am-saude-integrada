import { createHash } from "node:crypto";
import { z } from "zod";
import type { Prisma, PrismaClient } from "../../../../shared/database/generated/prisma/client";
import { autorizar, type Solicitante } from "../../../../shared/auth/policies/servidor";
import { AcessoNegado } from "../../../../shared/auth/policies/erros";
import { contextoPaciente, contextoServico } from "../cobrancas";
import { travarRazao } from "../recebiveis";
import { AuditoriaFinanceiraIndisponivel } from "../precos";
import { registrarCompetenciaNaTransacao } from "./competencias";
import {
  competenciaMensalSchema,
  projetarCompetenciaMensalidade,
  ConflitoMensalidade,
} from "../../domain/mensalidades/contrato";
const civil = (d: Date) => d.toISOString().slice(0, 10);
/** Comando interno explícito, inclusive para competência futura contratada.
 * O futuro agendador deve limitar seus pedidos ao mês corrente no fuso da clínica.
 * Não confirma sessão/outbox, não lança pagamento e não cria repasse.
 */
export async function emitirMensalidadeNaTransacao(
  tx: Prisma.TransactionClient,
  ator: Solicitante,
  entrada: unknown,
) {
  const d = z
    .strictObject({ contratoId: z.uuid(), competencia: competenciaMensalSchema })
    .parse(entrada);
  await autorizar(tx, ator, "financeiro", "criar");
  await travarRazao(tx, ator.clinicaId);
  await autorizar(tx, ator, "financeiro", "criar");
  const m = await registrarCompetenciaNaTransacao(tx, ator, d);
  const anterior = await tx.itemCobranca.findUnique({
    where: { competenciaMensalidadeId: m.id },
    select: { cobrancaId: true },
  });
  if (anterior) return { id: anterior.cobrancaId, competenciaId: m.id, reutilizado: true };
  const c = await tx.contratoMensalidade.findFirst({
    where: { id: d.contratoId, clinicaId: ator.clinicaId },
  });
  if (!c) throw new AcessoNegado();
  const e = await tx.encerramentoMensalidade.findUnique({
    where: { contratoId: c.id },
    select: { encerraEm: true },
  });
  if (
    !projetarCompetenciaMensalidade({
      contrato: {
        id: c.id,
        clinicaId: c.clinicaId,
        pacienteId: c.pacienteId,
        servicoId: c.servicoId,
        profissionalId: c.profissionalId,
        valorMensalCentavos: c.valorMensalCentavos,
        diaVencimento: c.diaVencimento,
        iniciaEm: civil(c.iniciaEm),
        terminaEm: c.terminaEm ? civil(c.terminaEm) : null,
      },
      encerramentoEm: e ? civil(e.encerraEm) : null,
      competencia: d.competencia,
    })
  )
    throw new ConflitoMensalidade("Competência fora da vigência atual. Solicite conciliação.");
  await contextoPaciente(tx, ator, c.pacienteId, c.responsavelId);
  await contextoServico(tx, ator, c.servicoId, c.profissionalId);
  if (
    !(await tx.servico.findFirst({
      where: { id: c.servicoId, clinicaId: ator.clinicaId, especialidade: "psicologia" },
      select: { id: true },
    }))
  )
    throw new AcessoNegado();
  const pedidoHash = createHash("sha256")
    .update(JSON.stringify({ tipo: "mensalidade", competenciaId: m.id }))
    .digest("hex");
  const cobranca = await tx.cobranca.create({
    data: {
      clinicaId: ator.clinicaId,
      pacienteId: c.pacienteId,
      responsavelId: c.responsavelId,
      autorId: ator.id,
      chavePedido: m.id,
      pedidoHash,
      vencimento: new Date(m.vencimento),
      brutoCentavos: m.valorCentavos,
      descontoCentavos: 0,
      liquidoCentavos: m.valorCentavos,
    },
  });
  await tx.itemCobranca.create({
    data: {
      cobrancaId: cobranca.id,
      competenciaMensalidadeId: m.id,
      ordem: 0,
      quantidade: 1,
      valorCentavos: m.valorCentavos,
    },
  });
  try {
    await tx.eventoFinanceiro.create({
      data: {
        clinicaId: ator.clinicaId,
        atorId: ator.id,
        recurso: "cobranca",
        registroId: cobranca.id,
        acao: "criar",
        correlacaoId: m.id,
      },
    });
  } catch {
    throw new AuditoriaFinanceiraIndisponivel();
  }
  return { id: cobranca.id, competenciaId: m.id, reutilizado: false };
}
export function criarEmissaoMensalidades(banco: PrismaClient) {
  return (ator: Solicitante, entrada: unknown) =>
    banco.$transaction((tx) => emitirMensalidadeNaTransacao(tx, ator, entrada), { timeout: 20000 });
}
