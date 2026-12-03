import type { Prisma } from "../../../shared/database/generated/prisma/client";
import {
  autorizar,
  carregarSujeito,
  type Solicitante,
} from "../../../shared/auth/policies/servidor";
import { AcessoNegado } from "../../../shared/auth/policies/erros";
import { dataCivil } from "../../pacientes/domain/datas";
import {
  ErroAgenda,
  pedidoPreparacaoSchema,
  janelasSchema,
  semanaSchema,
} from "../domain/configuracao";
const falhar = (m: string) => {
  throw new ErroAgenda(400, "SELECAO_INVALIDA", m);
};
/** Contrato interno da futura criação de sessão: chamar na mesma transação da reserva e persistir a cópia retornada. */
export async function prepararDadosSessao(
  tx: Prisma.TransactionClient,
  ator: Solicitante,
  entrada: unknown,
) {
  const escopo = await autorizar(tx, ator, "agenda", "criar");
  const d = pedidoPreparacaoSchema.parse(entrada);
  if (escopo.proprioProfissional && escopo.profissionalId !== d.profissionalId)
    throw new AcessoNegado();
  // Mesmo lock da edição cadastral evita seleção concorrente com inativação/alteração.
  await tx.$queryRaw`SELECT id FROM "Clinica" WHERE id=${ator.clinicaId}::uuid FOR SHARE`;
  const clinica = await tx.clinica.findUniqueOrThrow({
    where: { id: ator.clinicaId },
    select: { fusoHorario: true },
  });
  const servico = await tx.servico.findFirst({
    where: { id: d.servicoId, clinicaId: ator.clinicaId, ativo: true },
  });
  if (!servico) return falhar("Selecione um serviço ativo da clínica.");
  if (servico.modalidade !== "ambas" && servico.modalidade !== d.modalidade)
    falhar("O serviço não oferece essa modalidade.");
  const profissional = await tx.profissional.findFirst({
    where: {
      id: d.profissionalId,
      clinicaId: ator.clinicaId,
    },
    select: {
      id: true,
      nome: true,
      ativo: true,
      versao: true,
      habilitacoes: {
        select: { ativo: true, especialidade: true, conselho: true },
      },
      usuario: {
        select: {
          ativo: true,
          desativadoEm: true,
          perfis: { select: { perfil: { select: { codigo: true } } } },
        },
      },
    },
  });
  if (!profissional || !profissional.ativo)
    return falhar("O profissional selecionado está inativo ou não pertence à clínica.");
  if (
    !profissional.habilitacoes.some(
      (h) =>
        h.ativo &&
        h.especialidade === servico.especialidade &&
        h.conselho === (servico.especialidade === "psicologia" ? "CRP" : "CREFITO"),
    )
  )
    return falhar(
      `O profissional não possui habilitação ativa em ${servico.especialidade === "psicologia" ? "Psicologia (CRP)" : "Fisioterapia (CREFITO)"}, exigida por este serviço.`,
    );
  const perfil = servico.especialidade === "psicologia" ? "psicologo" : "fisioterapeuta";
  if (
    profissional.usuario &&
    (!profissional.usuario.ativo ||
      profissional.usuario.desativadoEm ||
      !profissional.usuario.perfis.some((p) => p.perfil.codigo === perfil))
  )
    falhar("A conta do profissional não está habilitada para o serviço.");
  if (d.modalidade === "online" && d.salaId) falhar("Atendimento online não reserva sala.");
  const sala = d.salaId
    ? await tx.sala.findFirst({
        where: { id: d.salaId, clinicaId: ator.clinicaId, ativa: true },
        select: { id: true, nome: true, versao: true },
      })
    : null;
  if (d.modalidade === "presencial" && !sala)
    falhar("Atendimento presencial exige sala ativa da clínica.");
  const inicio = new Date(d.inicio),
    duracaoMin = d.duracaoMin ?? servico.duracaoMin,
    fim = new Date(inicio.getTime() + duracaoMin * 60000);
  if (inicio.getUTCSeconds() || inicio.getUTCMilliseconds())
    falhar("Use horários com precisão de minuto.");
  const fuso = clinica.fusoHorario,
    dia = dataCivil(inicio, fuso),
    diaFim = dataCivil(fim, fuso);
  const minutos = (v: Date) => {
    const p = new Intl.DateTimeFormat("en-GB", {
      timeZone: fuso,
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    }).formatToParts(v);
    return (
      Number(p.find((a) => a.type === "hour")!.value) * 60 +
      Number(p.find((a) => a.type === "minute")!.value)
    );
  };
  const a = minutos(inicio),
    b =
      diaFim === dia
        ? minutos(fim)
        : Date.parse(diaFim) - Date.parse(dia) === 86400000 && minutos(fim) === 0
          ? 1440
          : -1;
  // Rejeita cruzamentos de meia-noite e mudanças de offset, sem reinterpretar hora ambígua.
  if (b <= a || b - a !== duracaoMin)
    falhar("A sessão precisa caber em um dia local, sem mudança de fuso durante o intervalo.");
  const semanal = await tx.disponibilidadeProfissional.findUnique({
    where: { profissionalId: d.profissionalId },
  });
  const excecao = await tx.excecaoDisponibilidade.findUnique({
    where: {
      profissionalId_data: { profissionalId: d.profissionalId, data: new Date(dia + "T00:00:00Z") },
    },
  });
  const numeroDia = new Date(dia + "T00:00:00Z").getUTCDay();
  const janelas = excecao
    ? janelasSchema.parse(excecao.janelas)
    : semanaSchema.parse(semanal?.semana ?? []).filter((j) => j.dia === numeroDia);
  const regular = janelas.some((j) => j.inicio <= a && j.fim >= b);
  const sujeito = await carregarSujeito(tx, ator);
  if (!regular && (!sujeito.perfis.includes("admin") || !d.motivoExcecao))
    throw new ErroAgenda(
      403,
      "FORA_DISPONIBILIDADE",
      "Fora da disponibilidade: somente admin pode autorizar com justificativa de ao menos dez caracteres.",
    );
  return {
    profissionalId: profissional.id,
    profissionalNome: profissional.nome,
    profissionalVersao: profissional.versao,
    servicoId: servico.id,
    servicoNome: servico.nome,
    servicoVersao: servico.versao,
    especialidade: servico.especialidade,
    duracaoPadraoMin: servico.duracaoMin,
    duracaoMin,
    modalidade: d.modalidade,
    salaId: sala?.id ?? null,
    salaNome: sala?.nome ?? null,
    salaVersao: sala?.versao ?? null,
    inicio: inicio.toISOString(),
    fim: fim.toISOString(),
    fusoHorario: fuso,
    disponibilidadeVersao: semanal?.versao ?? 0,
    excecaoDisponibilidadeId: excecao?.id ?? null,
    excecaoDisponibilidadeVersao: excecao?.versao ?? null,
    foraDisponibilidade: !regular,
    motivoExcecao: regular ? null : d.motivoExcecao!,
    autorizadaPorId: regular ? null : ator.id,
  };
}
