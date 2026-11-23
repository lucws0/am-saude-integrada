import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import type { PrismaClient } from "../../../shared/database/generated/prisma/client";
import { autorizar, type Solicitante } from "../../../shared/auth/policies/servidor";
import { AcessoNegado } from "../../../shared/auth/policies/erros";
import { venderPacoteSchema, calcularVendaPacote } from "../domain/pacotes/venda";
import { ConflitoCobranca } from "../domain/comandos-cobrancas";
import { contextoPaciente, contextoServico } from "./cobrancas";
import { aplicarSnapshotNaTransacao, AuditoriaFinanceiraIndisponivel } from "./precos";
import { consultarSaldos, travarRazao } from "./recebiveis";
import { saldoUnidadesPacote } from "./creditos-pacotes";

export function criarGestaoPacotes(banco: PrismaClient) {
  return {
    async vender(ator: Solicitante, entrada: unknown) {
      const d = venderPacoteSchema.parse(entrada);
      const pedidoHash = createHash("sha256").update(JSON.stringify(d)).digest("hex");
      return banco.$transaction(
        async (tx) => {
          await autorizar(tx, ator, "financeiro", "criar");
          await travarRazao(tx, ator.clinicaId);
          await autorizar(tx, ator, "financeiro", "criar");
          const existente = await tx.pacote.findFirst({
            where: {
              clinicaId: ator.clinicaId,
              autorId: ator.id,
              chavePedido: d.chavePedido,
            },
          });
          if (existente) {
            if (existente.pedidoHash !== pedidoHash)
              throw new ConflitoCobranca(
                "PEDIDO_DIVERGENTE",
                "Solicitação já utilizada com outros dados.",
              );
            const item = await tx.itemCobranca.findUniqueOrThrow({
              where: { id: existente.itemCobrancaId },
            });
            return { id: existente.id, cobrancaId: item.cobrancaId, reutilizado: true };
          }
          if (!d.profissionalId)
            throw new ConflitoCobranca(
              "CONTEXTO",
              "A venda inicial exige um profissional definido no contrato.",
            );
          await contextoPaciente(tx, ator, d.pacienteId, null);
          await contextoServico(tx, ator, d.servicoId, d.profissionalId);
          const snapshot = await aplicarSnapshotNaTransacao(tx, ator, {
            servicoId: d.servicoId,
            profissionalId: d.profissionalId,
            instante: new Date().toISOString(),
            chavePedido: randomUUID(),
          });
          const preco = z
            .object({ regraPrecoId: z.uuid(), valorCentavos: z.number().int() })
            .parse(snapshot.conteudo);
          if (preco.regraPrecoId !== d.regraConferidaId)
            throw new ConflitoCobranca(
              "PRECO_ALTERADO",
              "Preço vigente diferente do conferido. Confira a venda novamente.",
            );
          const id = randomUUID();
          let total: ReturnType<typeof calcularVendaPacote>;
          try {
            total = calcularVendaPacote({
              pacote: {
                id,
                clinicaId: ator.clinicaId,
                pacienteId: d.pacienteId,
                servicoId: d.servicoId,
                profissionalId: d.profissionalId,
                quantidade: d.quantidade,
                iniciaEm: d.iniciaEm,
                validadeAte: d.validadeAte,
              },
              snapshotPrecoId: snapshot.id,
              valorUnitarioCentavos: preco.valorCentavos,
            });
          } catch {
            throw new ConflitoCobranca(
              "VALORES",
              "Confira quantidade e preço positivo do pacote: o total deve respeitar o limite financeiro.",
            );
          }
          await autorizar(tx, ator, "financeiro", "criar");
          const c = await tx.cobranca.create({
            data: {
              clinicaId: ator.clinicaId,
              pacienteId: d.pacienteId,
              autorId: ator.id,
              chavePedido: d.chavePedido,
              pedidoHash,
              vencimento: new Date(`${d.vencimento}T00:00:00Z`),
              brutoCentavos: total.brutoCentavos,
              descontoCentavos: 0,
              liquidoCentavos: total.liquidoCentavos,
            },
          });
          const item = await tx.itemCobranca.create({
            data: {
              cobrancaId: c.id,
              snapshotPrecoId: snapshot.id,
              ordem: 0,
              quantidade: d.quantidade,
              valorCentavos: total.liquidoCentavos,
            },
          });
          await tx.pacote.create({
            data: {
              id,
              clinicaId: ator.clinicaId,
              pacienteId: d.pacienteId,
              servicoId: d.servicoId,
              profissionalId: d.profissionalId,
              autorId: ator.id,
              chavePedido: d.chavePedido,
              pedidoHash,
              itemCobrancaId: item.id,
              quantidade: d.quantidade,
              iniciaEm: new Date(`${d.iniciaEm}T00:00:00Z`),
              validadeAte: d.validadeAte ? new Date(`${d.validadeAte}T00:00:00Z`) : null,
            },
          });
          try {
            await tx.eventoFinanceiro.createMany({
              data: [
                {
                  clinicaId: ator.clinicaId,
                  atorId: ator.id,
                  recurso: "cobranca",
                  registroId: c.id,
                  acao: "criar",
                  correlacaoId: d.chavePedido,
                },
                {
                  clinicaId: ator.clinicaId,
                  atorId: ator.id,
                  recurso: "pacote",
                  registroId: id,
                  acao: "criar",
                  correlacaoId: d.chavePedido,
                },
              ],
            });
          } catch {
            throw new AuditoriaFinanceiraIndisponivel();
          }
          return { id, cobrancaId: c.id, reutilizado: false };
        },
        { timeout: 15000 },
      );
    },
    async obter(ator: Solicitante, entrada: unknown) {
      const { id } = z.strictObject({ id: z.uuid() }).parse(entrada);
      return banco.$transaction(async (tx) => {
        await autorizar(tx, ator, "financeiro", "ler");
        await travarRazao(tx, ator.clinicaId);
        await autorizar(tx, ator, "financeiro", "ler");
        const p = await tx.pacote.findFirst({ where: { id, clinicaId: ator.clinicaId } });
        if (!p) throw new AcessoNegado();
        const item = await tx.itemCobranca.findUniqueOrThrow({ where: { id: p.itemCobrancaId } });
        const c = await tx.cobranca.findUniqueOrThrow({ where: { id: item.cobrancaId } });
        const { saldos } = await consultarSaldos(tx, ator, [c]);
        const saldo = saldos.get(c.id)!;
        const paciente = await tx.paciente.findFirstOrThrow({
          where: { id: p.pacienteId, clinicaId: ator.clinicaId },
          select: { nome: true },
        });
        const servico = await tx.servico.findFirstOrThrow({
          where: { id: p.servicoId, clinicaId: ator.clinicaId },
          select: { nome: true },
        });
        const profissional = await tx.profissional.findFirstOrThrow({
          where: { id: p.profissionalId, clinicaId: ator.clinicaId },
          select: { nome: true },
        });

        return {
          id: p.id,
          pacienteNome: paciente.nome,
          servicoNome: servico.nome,
          profissionalNome: profissional.nome,
          pacienteId: p.pacienteId,
          servicoId: p.servicoId,
          profissionalId: p.profissionalId,
          quantidade: p.quantidade,
          iniciaEm: p.iniciaEm.toISOString().slice(0, 10),
          validadeAte: p.validadeAte?.toISOString().slice(0, 10) ?? null,
          cobrancaId: c.id,
          valorTotalCentavos: c.liquidoCentavos,
          ...saldo,
          // Elegibilidade financeira não concede nem representa saldo de unidades.
          quitado: saldo.estado === "pago",
          unidades: await saldoUnidadesPacote(tx, p),
        };
      });
    },
  };
}
