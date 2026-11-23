import { createHash } from "node:crypto";
import { z } from "zod";
import type { PrismaClient } from "../../../shared/database/generated/prisma/client";
import {
  autorizar,
  carregarSujeito,
  type Solicitante,
} from "../../../shared/auth/policies/servidor";
import { AcessoNegado } from "../../../shared/auth/policies/erros";
import { ConflitoSaldoPacote } from "../domain/pacotes/saldo";
import { travarRazao } from "./recebiveis";
import { AuditoriaFinanceiraIndisponivel } from "./precos";

/** Aprovação administrativa, sem leitura de conteúdo clínico e sem estorno de dinheiro. */
export function criarAprovacaoAjustePacote(banco: PrismaClient) {
  return async (ator: Solicitante, entrada: unknown) => {
    const uuid = z.uuid().transform((v) => v.toLowerCase());
    const d = z
      .strictObject({
        chavePedido: uuid,
        consumoId: uuid,
        versaoSessao: z.number().int().min(2).max(2147483646),
        destino: z.enum(["faltou", "cancelado"]),
        motivo: z.enum(["erro_registro", "cancelamento_justificado"]),
      })
      .parse(entrada);
    const pedidoHash = createHash("sha256").update(JSON.stringify(d)).digest("hex");
    return banco.$transaction(async (tx) => {
      await autorizar(tx, ator, "financeiro", "alterar");
      await travarRazao(tx, ator.clinicaId);
      if (!(await carregarSujeito(tx, ator)).perfis.includes("admin")) throw new AcessoNegado();
      const existente = await tx.ajustePacote.findFirst({
        where: { clinicaId: ator.clinicaId, autorizadorId: ator.id, chavePedido: d.chavePedido },
      });
      if (existente) {
        if (existente.pedidoHash !== pedidoHash)
          throw new ConflitoSaldoPacote("Solicitação já usada com outro ajuste.");
        return { id: existente.id, reutilizado: true };
      }
      const consumo = await tx.movimentoPacote.findFirst({
        where: { id: d.consumoId, clinicaId: ator.clinicaId, tipo: "consumo" },
      });
      if (!consumo?.sessaoId) throw new AcessoNegado();
      await tx.$queryRaw`SELECT id FROM "Sessao" WHERE id=${consumo.sessaoId}::uuid FOR SHARE`;
      const sessao = await tx.sessao.findUniqueOrThrow({
        where: { id: consumo.sessaoId },
        select: { versao: true, status: true },
      });
      const ultimo = await tx.movimentoPacote.findFirst({
        where: { pacoteId: consumo.pacoteId, sessaoId: consumo.sessaoId },
        orderBy: { sequencia: "desc" },
        select: { id: true },
      });
      if (
        sessao.status !== "compareceu" ||
        sessao.versao !== d.versaoSessao ||
        ultimo?.id !== consumo.id
      )
        throw new ConflitoSaldoPacote("Sessão ou consumo mudou. Confira o ajuste novamente.");
      if (await tx.ajustePacote.findUnique({ where: { consumoId: consumo.id } }))
        throw new ConflitoSaldoPacote("Este consumo já possui uma aprovação de ajuste.");
      const a = await tx.ajustePacote.create({
        data: { ...d, clinicaId: ator.clinicaId, autorizadorId: ator.id, pedidoHash },
      });
      try {
        await tx.eventoFinanceiro.create({
          data: {
            clinicaId: ator.clinicaId,
            atorId: ator.id,
            recurso: "pacote",
            registroId: consumo.pacoteId,
            acao: "aplicar",
            correlacaoId: d.chavePedido,
          },
        });
      } catch {
        throw new AuditoriaFinanceiraIndisponivel();
      }
      return { id: a.id, reutilizado: false };
    });
  };
}
