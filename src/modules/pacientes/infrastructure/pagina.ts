import "server-only";
import { notFound } from "next/navigation";
import { z } from "zod";
import { obterBanco } from "../../../shared/database/client";
import {
  autorizar,
  carregarSujeito,
  type Solicitante,
} from "../../../shared/auth/policies/servidor";
import { AcessoNegado } from "../../../shared/auth/policies/erros";
import { definirEscopo } from "../../../shared/auth/policies/matriz";
import { criarGestaoPacientes } from "../application/pacientes";
import { criarConsultaProximosAtendimentos } from "../application/proximos-atendimentos";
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
async function permissoesPaginaPacientes(ator: Solicitante) {
  if (!(await podeAcessarPacientes(ator))) notFound();
  const podeEditar = await podeEditarPacientes(ator);
  let podeAutorizarExcecao = false;
  try {
    await obterBanco().$transaction((tx) => autorizar(tx, ator, "usuarios", "ler"));
    podeAutorizarExcecao = true;
  } catch (e) {
    if (!(e instanceof AcessoNegado)) throw e;
  }
  return { podeEditar, podeAutorizarExcecao };
}
export async function carregarPacientes(ator: Solicitante) {
  const permissoes = await permissoesPaginaPacientes(ator);
  return {
    lista: await criarGestaoPacientes(obterBanco()).listar(ator),
    ...permissoes,
  };
}
export async function carregarDetalhePaciente(ator: Solicitante, id: string) {
  if (!z.uuid().safeParse(id).success) notFound();
  const permissoes = await permissoesPaginaPacientes(ator);
  let paciente;
  try {
    paciente = await criarGestaoPacientes(obterBanco()).consultar(ator, id);
  } catch (e) {
    if (e instanceof AcessoNegado) notFound();
    throw e;
  }
  if (!paciente) notFound();
  const abas = await obterBanco().$transaction(async (tx) => {
    const sujeito = await carregarSujeito(tx, ator);
    const podeProntuario = Boolean(
      definirEscopo(sujeito, "registroPsicologico", "listar") ||
      definirEscopo(sujeito, "fisioterapia", "listar"),
    );
    return {
      podeAgendar: Boolean(definirEscopo(sujeito, "agenda", "criar")),
      podeAtendimentos: Boolean(definirEscopo(sujeito, "agenda", "ler")),
      podeProntuario,
      podeArquivos: podeProntuario,
      podeFinanceiro:
        sujeito.perfis.includes("admin") && Boolean(definirEscopo(sujeito, "financeiro", "ler")),
    };
  });
  return { paciente, ...permissoes, ...abas };
}

export async function carregarProximosAtendimentos(ator: Solicitante, pacienteId: string) {
  try {
    return await criarConsultaProximosAtendimentos(obterBanco()).listar(ator, pacienteId);
  } catch (e) {
    if (e instanceof AcessoNegado) notFound();
    throw e;
  }
}
