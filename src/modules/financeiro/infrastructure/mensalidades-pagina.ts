import "server-only";
import { notFound } from "next/navigation";
import type { Solicitante } from "../../../shared/auth/policies/servidor";
import { obterBanco } from "../../../shared/database/client";
import { podeGerirFinanceiro } from "./pagina";
import { criarGestaoPrecos } from "../application/precos";
import { criarConsultaMensalidades } from "../application/mensalidades/consultas";
import { dataFinanceiraNoFuso } from "../domain/cobrancas";
export async function carregarMensalidades(ator: Solicitante) {
  if (!(await podeGerirFinanceiro(ator))) notFound();
  const banco = obterBanco(),
    precos = criarGestaoPrecos(banco),
    contexto = await precos.contexto(ator);
  const hoje = dataFinanceiraNoFuso(new Date(contexto.agora), contexto.fuso),
    [ano, mes] = hoje.split("-").map(Number);
  return {
    hoje,
    proximoInicio: new Date(Date.UTC(ano, mes, 1)).toISOString().slice(0, 10),
    lista: await criarConsultaMensalidades(banco).listar(ator, {}),
    servicos: await precos.opcoes(ator, { tipo: "servico" }),
  };
}
export type InicialMensalidades = Awaited<ReturnType<typeof carregarMensalidades>>;
