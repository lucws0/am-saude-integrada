import "server-only";
import { notFound } from "next/navigation";
import { obterBanco } from "../../../shared/database/client";
import type { Solicitante } from "../../../shared/auth/policies/servidor";
import { AcessoNegado } from "../../../shared/auth/policies/erros";
import { autorizarPoliticaFaturamento } from "../application/politica-faturamento";
import {
  criarConsultaLegadoFaturamento,
  criarResumoLegadoFaturamento,
} from "../application/legado-faturamento";
export async function exigirAdminLegado(ator: Solicitante) {
  try {
    return await obterBanco().$transaction(async (tx) => {
      await autorizarPoliticaFaturamento(tx, ator);
      return tx.clinica.findUniqueOrThrow({
        where: { id: ator.clinicaId },
        select: { fusoHorario: true },
      });
    });
  } catch (e) {
    if (e instanceof AcessoNegado) notFound();
    throw e;
  }
}
export async function carregarLegadoFaturamento(ator: Solicitante) {
  const { fusoHorario } = await exigirAdminLegado(ator),
    banco = obterBanco();
  try {
    const resumo = await criarResumoLegadoFaturamento(banco)(ator);
    const lista = await criarConsultaLegadoFaturamento(banco)(ator, {});
    return { fuso: fusoHorario, dados: { resumo, lista }, erro: "" };
  } catch (e) {
    if (e instanceof AcessoNegado) notFound();
    return {
      fuso: fusoHorario,
      dados: null,
      erro: "Não foi possível carregar o diagnóstico financeiro. Tente novamente.",
    };
  }
}
export type InicialLegadoFaturamento = Awaited<ReturnType<typeof carregarLegadoFaturamento>>;
