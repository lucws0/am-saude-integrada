import "server-only";
import { notFound } from "next/navigation";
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
export async function carregarPaginaProntuario(ator: Solicitante) {
  const especialidades = await especialidadesPermitidas(ator);
  if (!especialidades.length) notFound();
  const pacientes = await criarGestaoProntuarios(obterBanco()).pacientes(ator, {
    especialidade: especialidades[0],
  });
  const clinica = await obterBanco().clinica.findUniqueOrThrow({
    where: { id: ator.clinicaId },
    select: { fusoHorario: true },
  });
  return {
    usuarioId: ator.id,
    especialidades,
    pacientes: pacientes.pacientes,
    proximo: pacientes.proximo,
    fuso: clinica.fusoHorario,
  };
}
