import "server-only";
import { notFound } from "next/navigation";
import { obterBanco } from "../../../shared/database/client";
import { podeGerirFinanceiro } from "./pagina";
import { carregarSujeito, type Solicitante } from "../../../shared/auth/policies/servidor";
import { criarConsultaPacotes } from "../application/consultas-pacotes";
import { criarGestaoPrecos } from "../application/precos";
import { dataFinanceiraNoFuso } from "../domain/cobrancas";
export async function carregarPacotes(ator: Solicitante) {
  if (!(await podeGerirFinanceiro(ator))) notFound();
  const banco = obterBanco(),
    g = criarGestaoPrecos(banco),
    contexto = await g.contexto(ator);
  return {
    ...contexto,
    podeAprovarAjuste: await banco.$transaction(async (tx) =>
      (await carregarSujeito(tx, ator)).perfis.includes("admin"),
    ),
    hoje: dataFinanceiraNoFuso(new Date(contexto.agora), contexto.fuso),
    servicos: await g.opcoes(ator, { tipo: "servico" }),
    lista: await criarConsultaPacotes(banco).listar(ator, {}),
  };
}
export type InicialPacotes = Awaited<ReturnType<typeof carregarPacotes>>;
