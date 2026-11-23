import "server-only";
import { notFound } from "next/navigation";
import { obterBanco } from "../../../shared/database/client";
import { autorizar, type Solicitante } from "../../../shared/auth/policies/servidor";
import { AcessoNegado } from "../../../shared/auth/policies/erros";
import { criarGestaoPacientes } from "../application/pacientes";
export async function podeAcessarPacientes(ator: Solicitante) {
  try {
    await obterBanco().$transaction((tx) =>
      autorizar(tx, ator, "pacienteAdministrativo", "listar"),
    );
    return true;
  } catch (e) {
    if (e instanceof AcessoNegado) return false;
    throw e;
  }
}
export async function podeEditarPacientes(ator: Solicitante) {
  try {
    await obterBanco().$transaction((tx) =>
      autorizar(tx, ator, "pacienteAdministrativo", "alterar"),
    );
    return true;
  } catch (e) {
    if (e instanceof AcessoNegado) return false;
    throw e;
  }
}
export async function carregarPacientes(ator: Solicitante) {
  if (!(await podeAcessarPacientes(ator))) notFound();
  const podeEditar = await podeEditarPacientes(ator);
  let podeAutorizarExcecao = false;
  try {
    await obterBanco().$transaction((tx) => autorizar(tx, ator, "usuarios", "ler"));
    podeAutorizarExcecao = true;
  } catch (e) {
    if (!(e instanceof AcessoNegado)) throw e;
  }
  return {
    lista: await criarGestaoPacientes(obterBanco()).listar(ator),
    podeEditar,
    podeAutorizarExcecao,
  };
}
