import { createHash } from "node:crypto";
import { z } from "zod";
import type { Prisma, PrismaClient } from "../../../shared/database/generated/prisma/client";
import type { Solicitante } from "../../../shared/auth/policies/servidor";
import { ErroAgenda, pedidoPreparacaoSchema } from "../domain/configuracao";
import { novaRegraSchema, planejarSucessao } from "../domain/recorrencia/sucessao";
import { prepararDadosSessao } from "./preparar-sessao";
import { carregarSerieParaAlteracao } from "./serie-contexto";
export const pedidoPreviaSucessaoSchema = z.strictObject({
  aPartirDe: z.string().max(16),
  novaRegra: novaRegraSchema,
  salaId: z.uuid().optional(),
  duracaoMin: pedidoPreparacaoSchema.shape.duracaoMin,
  motivoExcecao: pedidoPreparacaoSchema.shape.motivoExcecao,
});
export async function previaSucessaoNaTransacao(
  tx: Prisma.TransactionClient,
  ator: Solicitante,
  id: string,
  entrada: unknown,
) {
  z.uuid().parse(id);
  const d = pedidoPreviaSucessaoSchema.parse(entrada);
  const { serie, originais } = await carregarSerieParaAlteracao(tx, ator, id);
  if (serie.sucessora)
    throw new ErroAgenda(
      409,
      "SERIE_SUBSTITUIDA",
      "Esta série já tem uma sucessora. Abra a versão atual para alterar o próximo trecho.",
    );
  const plano = planejarSucessao({
    ocorrencias: originais.map((o) => ({
      ocorrenciaId: o.id,
      sessaoId: o.sessaoId,
      identidadeOriginal: o.identidadeOriginal,
      inicio: o.sessao.inicio.toISOString(),
      status: o.sessao.status,
      preservada: o.preservada,
    })),
    aPartirDe: d.aPartirDe,
    novaRegra: d.novaRegra,
    fusoHorario: serie.fusoHorario,
    agora: new Date(),
  });
  const aAlterar = new Set(plano.alterar.map((o) => o.ocorrenciaId));
  const ocupacoesIgnoradas = originais
    .filter((o) => aAlterar.has(o.id))
    .map((o) => o.sessao.ocupacaoId);
  const configuracoes = [],
    alterar = [];
  for (const o of plano.alterar) {
    const origem = originais.find((s) => s.id === o.ocorrenciaId)!.sessao;
    const salaId = d.salaId ?? origem.salaId;
    let impedimento: { codigo: string; mensagem: string } | null = null,
      novoFim: string | null = null;
    let salaNome: string | null = null;
    try {
      const snapshot = await prepararDadosSessao(tx, ator, {
        profissionalId: serie.profissionalId,
        servicoId: serie.servicoId,
        modalidade: origem.modalidade,
        salaId,
        inicio: o.destino.inicio,
        duracaoMin: d.duracaoMin ?? (origem.fim.getTime() - origem.inicio.getTime()) / 60000,
        motivoExcecao: d.motivoExcecao,
      });
      configuracoes.push(snapshot);
      novoFim = snapshot.fim;
      salaNome = snapshot.salaNome;
      if (
        !(await tx.vinculoAssistencial.findFirst({
          where: {
            clinicaId: ator.clinicaId,
            pacienteId: serie.pacienteId,
            profissionalId: serie.profissionalId,
            ativo: true,
            finalidade: "assistencia",
            iniciaEm: { lte: new Date(o.destino.inicio) },
            OR: [{ encerraEm: null }, { encerraEm: { gte: new Date(novoFim) } }],
          },
          select: { id: true },
        }))
      )
        throw new ErroAgenda(
          400,
          "VINCULO_INELEGIVEL",
          "O vínculo assistencial não cobre o novo horário.",
        );
      if (
        await tx.reservaAgenda.findFirst({
          where: {
            clinicaId: ator.clinicaId,
            ativa: true,
            ocupacaoId: { notIn: ocupacoesIgnoradas },
            inicio: { lt: new Date(novoFim) },
            fim: { gt: new Date(o.destino.inicio) },
            OR: [
              { recursoTipo: "paciente", recursoId: serie.pacienteId },
              { recursoTipo: "profissional", recursoId: serie.profissionalId },
              ...(salaId ? [{ recursoTipo: "sala", recursoId: salaId }] : []),
            ],
          },
          select: { id: true },
        })
      )
        throw new ErroAgenda(
          409,
          "CONFLITO_HORARIO",
          "O novo horário conflita com uma reserva que será preservada.",
        );
    } catch (e) {
      if (!(e instanceof ErroAgenda)) throw e;
      impedimento = { codigo: e.codigo, mensagem: e.message };
    }
    alterar.push({
      ocorrenciaId: o.ocorrenciaId,
      sessaoId: o.sessaoId,
      identidadeOriginal: o.identidadeOriginal,
      versao: origem.versao,
      inicioAtual: o.inicio,
      fimAtual: origem.fim.toISOString(),
      identidadeSucessora: o.destino.identidadeOriginal,
      novoInicio: o.destino.inicio,
      novoFim,
      salaId,
      salaNome,
      impedimento,
    });
  }
  const resultado = {
    serieId: serie.id,
    fusoHorario: serie.fusoHorario,
    regraSucessora: plano.regraSucessora,
    alterar,
    preservadas: plano.preservadas,
    podeAlterar: alterar.every((o) => !o.impedimento),
  };
  return {
    ...resultado,
    assinaturaPrevia: createHash("sha256")
      .update(
        JSON.stringify({
          d,
          serie,
          resultado,
          configuracoes,
          versoes: originais.map((o) => ({ id: o.id, versao: o.sessao.versao })),
        }),
      )
      .digest("hex"),
  };
}
export function criarPreviaSucessao(banco: PrismaClient) {
  return async (ator: Solicitante, id: string, entrada: unknown) =>
    banco.$transaction((tx) => previaSucessaoNaTransacao(tx, ator, id, entrada), {
      timeout: 30000,
    });
}
export type PreviaSucessao = Awaited<ReturnType<typeof previaSucessaoNaTransacao>>;
