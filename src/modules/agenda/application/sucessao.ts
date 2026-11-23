import { travarRazao } from "../../financeiro/application/recebiveis";
import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import type { PrismaClient } from "../../../shared/database/generated/prisma/client";
import { autorizar, type Solicitante } from "../../../shared/auth/policies/servidor";
import { carregarChaveiro, type ChaveiroClinico } from "../../../shared/crypto/campos";
import { ErroAgenda } from "../domain/configuracao";
import { traduzirErroReserva } from "../infrastructure/reservas-postgres";
import { pedidoPreviaSucessaoSchema, previaSucessaoNaTransacao } from "./previa-sucessao";
import { carregarSerieParaAlteracao } from "./serie-contexto";
import { executarOperacaoNaTransacao } from "./operacoes";
import { liberarRecursos } from "./reservas";
export const comandoSucessaoSchema = z.strictObject({
  chavePedido: z.uuid(),
  assinaturaPrevia: z.string().regex(/^[a-f0-9]{64}$/),
  motivo: z
    .string()
    .trim()
    .min(10)
    .max(300)
    .refine((s) => !/[\x00-\x1f\x7f]/.test(s)),
  dados: pedidoPreviaSucessaoSchema,
});
export function criarSucessaoSerie(
  banco: PrismaClient,
  obterChaves: () => ChaveiroClinico = carregarChaveiro,
) {
  return async (ator: Solicitante, id: string, entrada: unknown) => {
    z.uuid().parse(id);
    const d = comandoSucessaoSchema.parse(entrada);
    const pedidoHash = createHash("sha256")
      .update(JSON.stringify({ id, ...d }))
      .digest("hex");
    try {
      return await banco.$transaction(
        async (tx) => {
          await autorizar(tx, ator, "agenda", "alterar");
          await travarRazao(tx, ator.clinicaId);
          await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(hashtextextended(${`sucessao-pedido:${ator.clinicaId}:${ator.id}:${d.chavePedido}`},0))`;
          await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(hashtextextended(${`sucessao-serie:${ator.clinicaId}:${id}`},0))`;
          const contexto = await carregarSerieParaAlteracao(tx, ator, id);
          const anterior = await tx.serieRecorrente.findUnique({
            where: {
              clinicaId_registradoPorId_chavePedido: {
                clinicaId: ator.clinicaId,
                registradoPorId: ator.id,
                chavePedido: d.chavePedido,
              },
            },
            select: { id: true, anteriorId: true, pedidoHash: true },
          });
          if (anterior) {
            if (anterior.anteriorId !== id || anterior.pedidoHash !== pedidoHash)
              throw new ErroAgenda(
                409,
                "PEDIDO_DIVERGENTE",
                "Este envio já foi usado com outra alteração de série.",
              );
            return { id: anterior.id, anteriorId: id };
          }
          if (contexto.serie.sucessora)
            throw new ErroAgenda(
              409,
              "SERIE_SUBSTITUIDA",
              "Esta série já foi substituída. Abra a versão atual para alterar o próximo trecho.",
            );
          for (const sessaoId of [...new Set(contexto.originais.map((o) => o.sessaoId))].sort())
            await tx.$queryRaw`SELECT id FROM "Sessao" WHERE id=${sessaoId}::uuid AND "clinicaId"=${ator.clinicaId}::uuid FOR UPDATE`;
          const previa = await previaSucessaoNaTransacao(tx, ator, id, d.dados);
          if (!previa.podeAlterar)
            throw new ErroAgenda(
              409,
              "SERIE_IMPEDIDA",
              `Nenhuma alteração salva. Confira os novos horários: ${previa.alterar
                .filter((o) => o.impedimento)
                .map((o) => o.identidadeSucessora.slice(0, 10))
                .join(", ")}. Gere outra prévia.`,
            );
          if (previa.assinaturaPrevia !== d.assinaturaPrevia)
            throw new ErroAgenda(
              409,
              "PREVIA_DESATUALIZADA",
              "A série ou sua configuração mudou. Gere e revise uma nova prévia.",
            );
          const { serie, originais } = await carregarSerieParaAlteracao(tx, ator, id);
          if (
            previa.alterar.every((o) => {
              const origem = originais.find((s) => s.id === o.ocorrenciaId)!.sessao;
              return (
                o.novoInicio === origem.inicio.toISOString() &&
                o.novoFim === origem.fim.toISOString() &&
                o.salaId === origem.salaId
              );
            })
          )
            throw new ErroAgenda(
              400,
              "SEM_ALTERACAO",
              "Altere o horário, a duração ou a sala do trecho selecionado.",
            );
          const sucessora = await tx.serieRecorrente.create({
            data: {
              clinicaId: ator.clinicaId,
              pacienteId: serie.pacienteId,
              profissionalId: serie.profissionalId,
              servicoId: serie.servicoId,
              registradoPorId: ator.id,
              chavePedido: d.chavePedido,
              pedidoHash,
              fusoHorario: serie.fusoHorario,
              regra: previa.regraSucessora,
              anteriorId: id,
              aPartirDe: d.dados.aPartirDe,
              motivoSucessao: d.motivo,
            },
          });
          const reservasLiberadas = new Set<string>();
          for (const o of previa.alterar) {
            const origem = originais.find((s) => s.id === o.ocorrenciaId)!.sessao;
            const ocupacao = await tx.ocupacaoAgenda.findUniqueOrThrow({
              where: { id: origem.ocupacaoId },
              select: { versao: true },
            });
            await liberarRecursos(tx, ator, {
              id: origem.ocupacaoId,
              versao: ocupacao.versao,
              motivo: `Sucessão de série ${id}. Justificativa completa na série sucessora.`,
            });
            reservasLiberadas.add(origem.ocupacaoId);
          }
          for (const o of previa.preservadas) {
            if (!o.identidadeSucessora) continue;
            const origem = originais.find((s) => s.id === o.ocorrenciaId)!;
            await tx.posicaoPreservadaSerie.create({
              data: {
                serieId: sucessora.id,
                identidadeOriginal: o.identidadeSucessora,
                origemOcorrenciaId: origem.origemOcorrenciaId,
              },
            });
          }
          for (const o of previa.alterar) {
            const origem = originais.find((s) => s.id === o.ocorrenciaId)!.sessao;
            const resultado = await executarOperacaoNaTransacao(
              tx,
              ator,
              o.sessaoId,
              {
                chavePedido: randomUUID(),
                versao: o.versao,
                acao: "remarcar",
                motivo: d.motivo,
                destino: {
                  inicio: o.novoInicio,
                  duracaoMin: (Date.parse(o.novoFim!) - Date.parse(o.novoInicio)) / 60000,
                  ...(origem.modalidade === "presencial" ? { salaId: o.salaId } : {}),
                  ...(d.dados.motivoExcecao ? { motivoExcecao: d.dados.motivoExcecao } : {}),
                },
              },
              obterChaves,
              reservasLiberadas,
            );
            if (!resultado.novaSessaoId)
              throw new ErroAgenda(
                409,
                "SUCESSORA_INCOMPLETA",
                "A alteração não gerou todas as substitutas.",
              );
            await tx.ocorrenciaSerie.create({
              data: {
                serieId: sucessora.id,
                identidadeOriginal: o.identidadeSucessora,
                sessaoId: resultado.novaSessaoId,
              },
            });
          }
          return { id: sucessora.id, anteriorId: id };
        },
        { timeout: 60000 },
      );
    } catch (e) {
      return traduzirErroReserva(e);
    }
  };
}
