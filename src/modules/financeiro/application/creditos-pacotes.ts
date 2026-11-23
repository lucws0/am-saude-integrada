import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import type {
  Prisma,
  PrismaClient,
  Pacote,
} from "../../../shared/database/generated/prisma/client";
import { autorizar, type Solicitante } from "../../../shared/auth/policies/servidor";
import { AcessoNegado } from "../../../shared/auth/policies/erros";
import {
  calcularSaldoPacote,
  conferirNovaReservaPacote,
  ConflitoSaldoPacote,
} from "../domain/pacotes/saldo";
import { dataFinanceiraNoFuso } from "../domain/cobrancas";
import { travarRazao, consultarSaldos } from "./recebiveis";
import { AuditoriaFinanceiraIndisponivel } from "./precos";

export async function saldoUnidadesPacote(tx: Prisma.TransactionClient, p: Pacote) {
  const movimentos = await tx.movimentoPacote.findMany({
    where: { pacoteId: p.id },
    orderBy: { sequencia: "asc" },
    select: { id: true, sequencia: true, tipo: true, sessaoId: true },
  });
  const saldo = calcularSaldoPacote(
    {
      id: p.id,
      clinicaId: p.clinicaId,
      pacienteId: p.pacienteId,
      servicoId: p.servicoId,
      profissionalId: p.profissionalId,
      quantidade: p.quantidade,
      iniciaEm: p.iniciaEm.toISOString().slice(0, 10),
      validadeAte: p.validadeAte?.toISOString().slice(0, 10) ?? null,
    },
    movimentos,
  );
  const [encerrado] = await tx.$queryRaw<
    { id: string; unidadesEncerradas: number }[]
  >`SELECT id,"unidadesEncerradas" FROM "EncerramentoPacoteRegraA" WHERE "pacoteId"=${p.id}::uuid AND "clinicaId"=${p.clinicaId}::uuid`;
  return {
    ...saldo,
    estado: encerrado ? ("encerrado" as const) : saldo.estado,
    livres: encerrado ? 0 : saldo.livres,
    unidadesEncerradas: encerrado?.unidadesEncerradas ?? 0,
  };
}

export function criarGestaoCreditosPacotes(banco: PrismaClient) {
  return {
    async movimentar(ator: Solicitante, entrada: unknown) {
      const d = z
        .strictObject({
          chavePedido: z.uuid().transform((v) => v.toLowerCase()),
          pacoteId: z.uuid().transform((v) => v.toLowerCase()),
          tipo: z.enum(["credito", "cancelamento", "reserva", "consumo", "liberacao"]),
          sessaoId: z
            .uuid()
            .transform((v) => v.toLowerCase())
            .optional(),
        })
        .refine(
          (d) => ["credito", "cancelamento"].includes(d.tipo) === (d.sessaoId === undefined),
          "Sessão incompatível com o movimento.",
        )
        .parse(entrada);
      const pedidoHash = createHash("sha256").update(JSON.stringify(d)).digest("hex");
      return banco.$transaction(async (tx) => {
        await autorizar(tx, ator, "financeiro", "alterar");
        await travarRazao(tx, ator.clinicaId);
        await autorizar(tx, ator, "financeiro", "alterar");
        const existente = await tx.movimentoPacote.findFirst({
          where: { clinicaId: ator.clinicaId, autorId: ator.id, chavePedido: d.chavePedido },
        });
        if (existente) {
          if (existente.pedidoHash !== pedidoHash)
            throw new ConflitoSaldoPacote("Solicitação já utilizada com outros dados.");
          return { id: existente.id, pacoteId: existente.pacoteId, reutilizado: true };
        }
        const p = await tx.pacote.findFirst({
          where: { id: d.pacoteId, clinicaId: ator.clinicaId },
        });
        if (!p) throw new AcessoNegado();
        const saldo = await saldoUnidadesPacote(tx, p);
        if (saldo.estado === "encerrado")
          throw new ConflitoSaldoPacote("Pacote encerrado: unidades indisponíveis.");
        if (d.tipo === "credito") {
          if (saldo.estado !== "aguardando_credito")
            throw new ConflitoSaldoPacote("Crédito já concedido ou cancelado.");
          const item = await tx.itemCobranca.findUniqueOrThrow({ where: { id: p.itemCobrancaId } });
          const c = await tx.cobranca.findUniqueOrThrow({ where: { id: item.cobrancaId } });
          const { saldos } = await consultarSaldos(tx, ator, [c]);
          if (saldos.get(c.id)?.estado !== "pago")
            throw new ConflitoSaldoPacote("Crédito exige quitação integral da venda.");
        } else if (
          d.tipo === "cancelamento" &&
          (saldo.estado !== "ativo" || saldo.reservadas || saldo.historicoConsumo)
        ) {
          throw new ConflitoSaldoPacote(
            "Cancelamento exige pacote ativo sem reserva ou histórico de uso.",
          );
        }
        const movimentos = await tx.movimentoPacote.findMany({
          where: { pacoteId: p.id },
          orderBy: { sequencia: "asc" },
          select: { id: true, sequencia: true, tipo: true, sessaoId: true },
        });
        const contrato = {
          id: p.id,
          clinicaId: p.clinicaId,
          pacienteId: p.pacienteId,
          servicoId: p.servicoId,
          profissionalId: p.profissionalId,
          quantidade: p.quantidade,
          iniciaEm: p.iniciaEm.toISOString().slice(0, 10),
          validadeAte: p.validadeAte?.toISOString().slice(0, 10) ?? null,
        };
        if (d.sessaoId) {
          await tx.$queryRaw`SELECT id FROM "Sessao" WHERE id=${d.sessaoId}::uuid AND "clinicaId"=${ator.clinicaId}::uuid FOR SHARE`;
          const sessao = await tx.sessao.findFirst({
            where: { id: d.sessaoId, clinicaId: ator.clinicaId },
            select: {
              id: true,
              pacienteId: true,
              servicoId: true,
              profissionalId: true,
              inicio: true,
              status: true,
            },
          });
          if (
            !sessao ||
            sessao.pacienteId !== p.pacienteId ||
            sessao.servicoId !== p.servicoId ||
            sessao.profissionalId !== p.profissionalId
          )
            throw new AcessoNegado();
          if (
            ["reserva", "consumo"].includes(d.tipo) &&
            (await tx.origemFaturamentoSessao.findFirst({
              where: { sessaoId: d.sessaoId, clinicaId: ator.clinicaId, tipo: "avulsa" },
              select: { sessaoId: true },
            }))
          )
            throw new ConflitoSaldoPacote("Sessão já possui origem avulsa. Solicite conciliação.");
          if (d.tipo === "reserva") {
            const cobertas = await tx.$queryRaw<{ tipo: string }[]>`SELECT m.tipo FROM (
              SELECT DISTINCT ON ("pacoteId") tipo FROM "MovimentoPacote" WHERE "sessaoId"=${d.sessaoId}::uuid AND "clinicaId"=${ator.clinicaId}::uuid ORDER BY "pacoteId",sequencia DESC
            ) m WHERE m.tipo IN ('reserva','consumo') LIMIT 1`;
            if (cobertas.length)
              throw new ConflitoSaldoPacote("Sessão já possui cobertura ativa de pacote.");
            if (!["agendado", "confirmado"].includes(sessao.status))
              throw new ConflitoSaldoPacote("Sessão não está disponível para reserva.");
            const clinica = await tx.clinica.findUniqueOrThrow({
              where: { id: ator.clinicaId },
              select: { fusoHorario: true },
            });
            conferirNovaReservaPacote(contrato, movimentos, {
              clinicaId: ator.clinicaId,
              pacienteId: sessao.pacienteId,
              servicoId: sessao.servicoId,
              profissionalId: sessao.profissionalId,
              dataSessao: dataFinanceiraNoFuso(sessao.inicio, clinica.fusoHorario),
            });
          }
          if (d.tipo === "consumo" && sessao.status !== "compareceu")
            throw new ConflitoSaldoPacote("Consumo exige comparecimento registrado.");
        }
        const novo = {
          id: randomUUID(),
          sequencia: movimentos.length + 1,
          tipo: d.tipo,
          sessaoId: d.sessaoId ?? null,
        };
        calcularSaldoPacote(contrato, [...movimentos, novo]);
        const movimento = await tx.movimentoPacote.create({
          data: {
            id: novo.id,
            clinicaId: ator.clinicaId,
            autorId: ator.id,
            pacoteId: p.id,
            chavePedido: d.chavePedido,
            pedidoHash,
            tipo: d.tipo,
            sequencia: novo.sequencia,
            sessaoId: novo.sessaoId,
          },
        });
        try {
          await tx.eventoFinanceiro.create({
            data: {
              clinicaId: ator.clinicaId,
              atorId: ator.id,
              recurso: "pacote",
              registroId: p.id,
              acao: d.tipo === "cancelamento" ? "cancelar" : "aplicar",
              correlacaoId: d.chavePedido,
            },
          });
        } catch {
          throw new AuditoriaFinanceiraIndisponivel();
        }
        return { id: movimento.id, pacoteId: p.id, reutilizado: false };
      });
    },
  };
}
