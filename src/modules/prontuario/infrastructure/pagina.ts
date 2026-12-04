import "server-only";
import { notFound } from "next/navigation";
import { z } from "zod";
import { obterBanco } from "../../../shared/database/client";
import { autorizar, type Solicitante } from "../../../shared/auth/policies/servidor";
import { AcessoNegado } from "../../../shared/auth/policies/erros";
import { recursoClinico } from "../domain/contratos";
import { criarGestaoProntuarios } from "../application/prontuarios";
export async function especialidadesPermitidas(ator: Solicitante) {
  return obterBanco().$transaction(async (tx) => {
    const permitidas: ("psicologia" | "fisioterapia")[] = [];
    for (const e of ["psicologia", "fisioterapia"] as const)
      try {
        await autorizar(tx, ator, recursoClinico(e), "listar");
        permitidas.push(e);
      } catch (erro) {
        if (!(erro instanceof AcessoNegado)) throw erro;
      }
    return permitidas;
  });
}
export async function carregarPaginaProntuario(ator: Solicitante, pacienteId?: string) {
  if (pacienteId !== undefined && !z.uuid().safeParse(pacienteId).success) notFound();
  const especialidades = await especialidadesPermitidas(ator);
  if (!especialidades.length) notFound();
  const gestao = criarGestaoProntuarios(obterBanco());
  let pacientes: Awaited<ReturnType<typeof gestao.pacientes>>;
  let permitidas = especialidades;
  let pacienteContexto: { id: string; nome: string } | null = null;
  if (pacienteId) {
    const vinculadas: typeof especialidades = [];
    for (const especialidade of especialidades) {
      const pagina = await gestao.pacientes(ator, { especialidade, pacienteId });
      if (!pagina.pacientes.length) continue;
      vinculadas.push(especialidade);
      pacienteContexto ??= pagina.pacientes[0];
    }
    if (!pacienteContexto) notFound();
    permitidas = vinculadas;
    pacientes = { pacientes: [pacienteContexto], proximo: null };
  } else {
    pacientes = await gestao.pacientes(ator, { especialidade: especialidades[0] });
  }
  let listaInicial: Awaited<ReturnType<typeof gestao.listar>> | null = null;
  if (pacienteContexto) {
    try {
      listaInicial = await gestao.listar(ator, {
        pacienteId: pacienteContexto.id,
        especialidade: permitidas[0],
      });
    } catch (erro) {
      if (erro instanceof AcessoNegado) notFound();
      throw erro;
    }
  }
  const clinica = await obterBanco().clinica.findUniqueOrThrow({
    where: { id: ator.clinicaId },
    select: { fusoHorario: true },
  });
  return {
    usuarioId: ator.id,
    especialidades: permitidas,
    pacientes: pacientes.pacientes,
    proximo: pacientes.proximo,
    fuso: clinica.fusoHorario,
    pacienteContexto,
    listaInicial,
  };
}
