import { z } from "zod";
const id = z.uuid().transform((v) => v.toLowerCase());
export const pacoteSchema = z
  .strictObject({
    id,
    clinicaId: id,
    pacienteId: id,
    servicoId: id,
    profissionalId: id.nullable(),
    quantidade: z.number().int().min(1).max(500),
    iniciaEm: z.iso.date(),
    validadeAte: z.iso.date().nullable(),
  })
  .refine(
    (p) => !p.validadeAte || p.validadeAte >= p.iniciaEm,
    "Validade deve ser posterior ou igual ao início.",
  );
const eventoSchema = z
  .strictObject({
    id,
    sequencia: z.number().int().positive(),
    tipo: z.enum(["credito", "reserva", "liberacao", "consumo", "devolucao", "cancelamento"]),
    sessaoId: id.nullable(),
  })
  .refine(
    (e) =>
      e.tipo === "credito" || e.tipo === "cancelamento" ? e.sessaoId === null : e.sessaoId !== null,
    "Sessão incompatível com o tipo do movimento.",
  );
export class ConflitoSaldoPacote extends Error {}
/** Contrato interno: o servidor futuro valida quitação, autorização e sessão antes de anexar eventos. */
export function calcularSaldoPacote(pacote: unknown, eventos: unknown) {
  const p = pacoteSchema.parse(pacote),
    movimentos = z.array(eventoSchema).parse(eventos),
    vistos = new Set<string>(),
    sessoes = new Map<string, "reservada" | "consumida" | "liberada" | "devolvida">();
  let creditado = false,
    cancelado = false,
    historicoConsumo = false,
    reservadas = 0,
    consumidas = 0;
  for (const [i, e] of movimentos.entries()) {
    if (e.sequencia !== i + 1 || vistos.has(e.id) || cancelado)
      throw new ConflitoSaldoPacote("Razão duplicado, fora de ordem ou já cancelado.");
    vistos.add(e.id);
    const livres = (creditado ? p.quantidade : 0) - reservadas - consumidas;
    if (e.tipo === "credito") {
      if (creditado) throw new ConflitoSaldoPacote("Crédito do pacote já concedido.");
      creditado = true;
      continue;
    }
    if (e.tipo === "cancelamento") {
      if (reservadas || consumidas || historicoConsumo)
        throw new ConflitoSaldoPacote(
          "Pacote reservado ou usado exige liberação e ajuste aprovado antes do estorno/cancelamento.",
        );
      cancelado = true;
      continue;
    }
    if (!creditado) throw new ConflitoSaldoPacote("Pacote ainda não possui crédito confirmado.");
    const sessao = e.sessaoId!,
      anterior = sessoes.get(sessao);
    if (e.tipo === "reserva") {
      if (livres < 1 || anterior === "reservada" || anterior === "consumida")
        throw new ConflitoSaldoPacote("Saldo insuficiente ou sessão já coberta.");
      sessoes.set(sessao, "reservada");
      reservadas++;
    }
    if (e.tipo === "liberacao") {
      if (anterior !== "reservada")
        throw new ConflitoSaldoPacote("A sessão não possui reserva ativa.");
      sessoes.set(sessao, "liberada");
      reservadas--;
    }
    if (e.tipo === "consumo") {
      if (anterior !== "reservada")
        throw new ConflitoSaldoPacote("Consumo exige reserva ativa da sessão.");
      sessoes.set(sessao, "consumida");
      reservadas--;
      consumidas++;
      historicoConsumo = true;
    }
    if (e.tipo === "devolucao") {
      if (anterior !== "consumida")
        throw new ConflitoSaldoPacote("Devolução exige consumo ativo da sessão.");
      sessoes.set(sessao, "devolvida");
      consumidas--;
    }
  }
  const livres = (creditado ? p.quantidade : 0) - reservadas - consumidas;
  return Object.freeze({
    estado: cancelado
      ? ("cancelado" as const)
      : creditado
        ? ("ativo" as const)
        : ("aguardando_credito" as const),
    creditos: creditado ? p.quantidade : 0,
    livres,
    reservadas,
    consumidas,
    historicoConsumo,
  });
}
/** Nova reserva: usar a data da sessão no fuso da clínica. Consumo exige reserva ativa, não crédito livre adicional. */
export function conferirNovaReservaPacote(pacote: unknown, eventos: unknown, contexto: unknown) {
  const p = pacoteSchema.parse(pacote),
    c = z
      .strictObject({
        clinicaId: id,
        pacienteId: id,
        servicoId: id,
        profissionalId: id,
        dataSessao: z.iso.date(),
      })
      .parse(contexto),
    saldo = calcularSaldoPacote(p, eventos);
  if (
    c.clinicaId !== p.clinicaId ||
    c.pacienteId !== p.pacienteId ||
    c.servicoId !== p.servicoId ||
    (p.profissionalId && p.profissionalId !== c.profissionalId)
  )
    throw new ConflitoSaldoPacote("Sessão fora do escopo contratado.");
  if (c.dataSessao < p.iniciaEm || (p.validadeAte && c.dataSessao > p.validadeAte))
    throw new ConflitoSaldoPacote("Sessão fora da validade do pacote.");
  if (saldo.estado !== "ativo" || saldo.livres < 1)
    throw new ConflitoSaldoPacote("Pacote sem saldo disponível.");
  return saldo;
}
