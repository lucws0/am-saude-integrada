import { z } from "zod";
import type { PrismaClient } from "../../../shared/database/generated/prisma/client";
import type { Solicitante } from "../../../shared/auth/policies/servidor";
import { autorizarPoliticaFaturamento } from "./politica-faturamento";
import { conferirAvulsaNaTransacao } from "./concluir-sessao/conferir-avulsa";
import { vincularAvulsaNaTransacao } from "./concluir-sessao/vincular-avulsa";

const id = z.uuid().transform((v) => v.toLowerCase());
const consulta = z.strictObject({ eventoId: id, itemCobrancaId: id });

/** Seleção humana de duas referências, sem inferir correspondência por preço/data. */
export function criarConciliacaoLegado(banco: PrismaClient) {
  return {
    conferir: (ator: Solicitante, entrada: unknown) =>
      banco.$transaction(
        async (tx) => {
          await autorizarPoliticaFaturamento(tx, ator);
          const d = consulta.parse(entrada);
          const c = await conferirAvulsaNaTransacao(tx, ator, d);
          const item = c.candidatas.itens[0];
          return {
            eventoId: c.eventoId,
            sessao: c.sessao,
            item,
            dataReferencia: c.dataReferencia,
            permiteVinculoConferido: item.estrutura === "item_individual",
            vinculoAutomaticoAutorizado: false as const,
            ativacaoAutorizada: false as const,
          };
        },
        { timeout: 20000 },
      ),
    vincular: (ator: Solicitante, entrada: unknown) =>
      banco.$transaction(
        async (tx) => {
          // Inclusive no reenvio: perfil atual antes de recuperar resultado anterior.
          await autorizarPoliticaFaturamento(tx, ator);
          return vincularAvulsaNaTransacao(tx, ator, entrada);
        },
        { timeout: 20000 },
      ),
  };
}
