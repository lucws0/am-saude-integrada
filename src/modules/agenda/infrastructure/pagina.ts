import "server-only";
import { notFound } from "next/navigation";
import { obterBanco } from "../../../shared/database/client";
import { AcessoNegado } from "../../../shared/auth/policies/erros";
import type { Solicitante } from "../../../shared/auth/policies/servidor";
import { acessoConfiguracao, criarConfiguracaoAgenda } from "../application/configuracao";
export async function podeConfigurarAgenda(ator: Solicitante) {
  try {
    await obterBanco().$transaction((tx) => acessoConfiguracao(tx, ator));
    return true;
  } catch (e) {
    if (e instanceof AcessoNegado) return false;
    throw e;
  }
}
export async function carregarConfiguracao(ator: Solicitante) {
  if (!(await podeConfigurarAgenda(ator))) notFound();
  return criarConfiguracaoAgenda(obterBanco()).listar(ator, { tipo: "servico" });
}

export async function podeCriarAgendamento(ator: Solicitante) {
  const { autorizar } = await import("../../../shared/auth/policies/servidor");
  try {
    await obterBanco().$transaction((tx) => autorizar(tx, ator, "agenda", "criar"));
    return true;
  } catch (e) {
    if (e instanceof AcessoNegado) return false;
    throw e;
  }
}
export async function carregarNovoAgendamento(ator: Solicitante) {
  const { autorizar, carregarSujeito } = await import("../../../shared/auth/policies/servidor");
  const { criarGestaoSessoes } = await import("../application/sessoes");
  let admin = false;
  let profissionalId: string | null = null;
  let fusoHorario = "";
  try {
    admin = await obterBanco().$transaction(async (tx) => {
      await autorizar(tx, ator, "agenda", "criar");
      fusoHorario = (
        await tx.clinica.findUniqueOrThrow({
          where: { id: ator.clinicaId },
          select: { fusoHorario: true },
        })
      ).fusoHorario;
      const sujeito = await carregarSujeito(tx, ator);
      profissionalId = sujeito.profissional?.id ?? null;
      return sujeito.perfis.includes("admin");
    });
  } catch (e) {
    if (e instanceof AcessoNegado) notFound();
    throw e;
  }
  const gestao = criarGestaoSessoes(obterBanco());
  const [paciente, servico, sala] = await Promise.all([
    gestao.opcoes(ator, { tipo: "paciente" }),
    gestao.opcoes(ator, { tipo: "servico" }),
    gestao.opcoes(ator, { tipo: "sala" }),
  ]);
  return { inicial: { paciente, servico, sala }, admin, profissionalId, fusoHorario };
}

export async function carregarCalendario(ator: Solicitante) {
  const { autorizar, carregarSujeito } = await import("../../../shared/auth/policies/servidor");
  const { dataCivil } = await import("../../pacientes/domain/datas");
  try {
    return await obterBanco().$transaction(async (tx) => {
      const escopo = await autorizar(tx, ator, "agenda", "listar");
      const clinica = await tx.clinica.findUniqueOrThrow({
        where: { id: ator.clinicaId },
        select: { fusoHorario: true },
      });
      const sujeito = await carregarSujeito(tx, ator);
      return {
        hoje: dataCivil(new Date(), clinica.fusoHorario),
        fusoHorario: clinica.fusoHorario,
        proprioProfissional: escopo.proprioProfissional,
        profissionalId: sujeito.profissional?.id ?? null,
      };
    });
  } catch (e) {
    if (e instanceof AcessoNegado) notFound();
    throw e;
  }
}

export async function carregarEdicaoSerie(
  ator: Solicitante,
  id: string,
  preferida?: string | string[],
) {
  const { z } = await import("zod");
  const { criarConsultaSerie } = await import("../application/serie-contexto");
  const { criarGestaoSessoes } = await import("../application/sessoes");
  const { ErroAgenda } = await import("../domain/configuracao");
  if (!z.uuid().safeParse(id).success) notFound();
  try {
    const inicial = await criarConsultaSerie(obterBanco())(ator, id);
    const salas =
      inicial.modalidade === "presencial" && !inicial.sucessoraId
        ? await criarGestaoSessoes(obterBanco()).opcoes(ator, { tipo: "sala" })
        : { itens: [], depois: null };
    const abertas = inicial.ocorrencias.filter(
      (o) =>
        !o.preservada &&
        ["agendado", "confirmado"].includes(o.status) &&
        new Date(o.inicio) > new Date(),
    );
    const corte =
      typeof preferida === "string" &&
      inicial.ocorrencias.some((o) => o.identidadeOriginal === preferida)
        ? preferida
        : (abertas[0]?.identidadeOriginal ?? inicial.ocorrencias[0]?.identidadeOriginal ?? "");
    return { inicial, salas, corte, temAbertas: abertas.length > 0 };
  } catch (e) {
    if (e instanceof AcessoNegado || (e instanceof ErroAgenda && e.status === 404)) notFound();
    throw e;
  }
}

export async function carregarApoioAgenda(ator: Solicitante) {
  const { criarGestaoBloqueios } = await import("../application/bloqueios");
  const contexto = await carregarCalendario(ator),
    cadastros = await carregarNovoAgendamento(ator);
  const profissionais = await criarGestaoBloqueios(obterBanco()).profissionais(ator);
  return { contexto, cadastros, profissionais };
}
