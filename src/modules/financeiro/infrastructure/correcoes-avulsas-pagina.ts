import "server-only";
import { z } from "zod";
import { notFound } from "next/navigation";
import { obterBanco } from "../../../shared/database/client";
import type { Solicitante } from "../../../shared/auth/policies/servidor";
import { AcessoNegado } from "../../../shared/auth/policies/erros";
import { prepararCancelamentoAvulsa } from "../application/concluir-sessao/cancelar-avulsa";
import { criarConferenciaCorrecoesAvulsas } from "../application/concluir-sessao/conferir-correcoes-avulsas";
export async function exigirAdminConferenciaAvulsa(ator: Solicitante) {
  try {
    await obterBanco().$transaction((tx) => prepararCancelamentoAvulsa(tx, ator));
  } catch (e) {
    if (e instanceof AcessoNegado) notFound();
    throw e;
  }
}
export async function carregarConferenciaAvulsa(
  ator: Solicitante,
  parametros: Record<string, string | string[] | undefined>,
) {
  const banco = obterBanco();
  try {
    await banco.$transaction((tx) => prepararCancelamentoAvulsa(tx, ator));
    const q = z
      .strictObject({ sessao: z.uuid().optional(), depois: z.uuid().optional() })
      .safeParse(parametros);
    if (!q.success) return { invalido: true as const };
    const consultas = criarConferenciaCorrecoesAvulsas(banco);
    const lista = await consultas.listar(ator, { depois: q.data.depois });
    const detalhe = q.data.sessao ? await consultas.obter(ator, { sessaoId: q.data.sessao }) : null;
    return { invalido: false as const, lista, detalhe, usuarioId: ator.id };
  } catch (e) {
    if (e instanceof AcessoNegado) notFound();
    throw e;
  }
}
