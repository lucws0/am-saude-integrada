import "server-only";
import { notFound } from "next/navigation";
import { obterBanco } from "../../../shared/database/client";
import { configuracaoAuth } from "../../../shared/auth/configuracao";
import { criarTransporteAcesso } from "../../../shared/email/transporte";
import { AcessoNegado } from "../domain/usuarios";
import { exigirAdmin, criarGestaoUsuarios, type Solicitante } from "../application/usuarios";
export async function ehAdmin(ator: Solicitante) {
  try {
    await obterBanco().$transaction((tx) => exigirAdmin(tx, ator));
    return true;
  } catch (erro) {
    if (erro instanceof AcessoNegado) return false;
    throw erro;
  }
}
export async function carregarEquipe(ator: Solicitante) {
  if (!(await ehAdmin(ator))) notFound();
  const config = configuracaoAuth();
  return criarGestaoUsuarios(obterBanco(), {
    secret: config.secret,
    origem: config.origem,
    transporte: criarTransporteAcesso(),
  }).listar(ator);
}
