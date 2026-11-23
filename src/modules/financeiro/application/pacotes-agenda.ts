import { createHash, randomUUID } from "node:crypto";
import type { Prisma } from "../../../shared/database/generated/prisma/client";
import {
  autorizar,
  carregarSujeito,
  type Solicitante,
} from "../../../shared/auth/policies/servidor";
import { AcessoNegado } from "../../../shared/auth/policies/erros";
import { ErroAgenda } from "../../agenda/domain/configuracao";
import {
  calcularSaldoPacote,
  conferirNovaReservaPacote,
  ConflitoSaldoPacote,
} from "../domain/pacotes/saldo";
import { dataFinanceiraNoFuso } from "../domain/cobrancas";
import { travarRazao } from "./recebiveis";
import { AuditoriaFinanceiraIndisponivel } from "./precos";

/** Compor após a alteração autorizada da sessão, na mesma transação.
 * O chamador adquire o lock financeiro ANTES de travar sessões, inclusive em lotes.
 * Não aceita pacote ou tipo de movimento fornecido pelo operador da agenda.
 */
export async function sincronizarPacoteAgenda(
  tx: Prisma.TransactionClient,
  ator: Solicitante,
  sessaoId: string,
  novaSessaoId: string | null,
) {
  const escopo = await autorizar(tx, ator, "agenda", "alterar");
  await travarRazao(tx, ator.clinicaId);
  const s = await tx.sessao.findFirst({
    where: { id: sessaoId, clinicaId: ator.clinicaId },
    select: { status: true, profissionalId: true, versao: true },
  });
  if (!s || (escopo.proprioProfissional && escopo.profissionalId !== s.profissionalId))
    throw new AcessoNegado();
  const coberturas = await tx.$queryRaw<
    { pacoteId: string; tipo: string }[]
  >`SELECT m."pacoteId",m.tipo FROM (
    SELECT DISTINCT ON ("pacoteId") "pacoteId",tipo FROM "MovimentoPacote" WHERE "sessaoId"=${sessaoId}::uuid AND "clinicaId"=${ator.clinicaId}::uuid ORDER BY "pacoteId",sequencia DESC
  ) m WHERE m.tipo IN ('reserva','consumo')`;
  if (!coberturas.length) return;
  if (coberturas.length !== 1)
    throw new ErroAgenda(
      409,
      "COBERTURA_DIVERGENTE",
      "Cobertura inconsistente. Solicite conferência financeira.",
    );
  const cobertura = coberturas[0];
  let ajusteId: string | null = null;
  if (cobertura.tipo === "consumo") {
    if (s.status === "compareceu") return;
    const consumo = await tx.movimentoPacote.findFirst({
      where: { pacoteId: cobertura.pacoteId, sessaoId },
      orderBy: { sequencia: "desc" },
      select: { id: true },
    });
    const ajuste = consumo
      ? await tx.ajustePacote.findUnique({ where: { consumoId: consumo.id } })
      : null;
    if (
      !ajuste ||
      ajuste.destino !== s.status ||
      ajuste.versaoSessao + 1 !== s.versao ||
      !(await carregarSujeito(tx, ator)).perfis.includes("admin") ||
      !(
        await carregarSujeito(tx, { id: ajuste.autorizadorId, clinicaId: ator.clinicaId })
      ).perfis.includes("admin")
    )
      throw new ErroAgenda(
        409,
        "PACOTE_EXIGE_AJUSTE",
        "A sessão já consumiu pacote. Solicite ajuste financeiro aprovado antes de corrigir o resultado.",
      );
    ajusteId = ajuste.id;
  }
  if (["agendado", "confirmado"].includes(s.status)) return;
  const p = await tx.pacote.findFirst({
    where: { id: cobertura.pacoteId, clinicaId: ator.clinicaId },
  });
  if (!p) throw new AcessoNegado();
  const contrato = {
    id: p.id,
    clinicaId: p.clinicaId,
    pacienteId: p.pacienteId,
    servicoId: p.servicoId,
    profissionalId: p.profissionalId,
    quantidade: p.quantidade,
    iniciaEm: p.iniciaEm.toISOString().slice(0, 10),
    validadeAte: p.validadeAte?.toISOString().slice(0, 10) ?? null,
  };
  async function anexar(tipo: "consumo" | "liberacao" | "reserva" | "devolucao", id: string) {
    const movimentos = await tx.movimentoPacote.findMany({
      where: { pacoteId: p!.id },
      orderBy: { sequencia: "asc" },
      select: { id: true, sequencia: true, tipo: true, sessaoId: true },
    });
    if (tipo === "reserva") {
      const nova = await tx.sessao.findFirst({
        where: { id, clinicaId: ator.clinicaId, remarcadaDeId: sessaoId },
        select: { pacienteId: true, servicoId: true, profissionalId: true, inicio: true },
      });
      if (!nova) throw new AcessoNegado();
      const clinica = await tx.clinica.findUniqueOrThrow({
        where: { id: ator.clinicaId },
        select: { fusoHorario: true },
      });
      conferirNovaReservaPacote(contrato, movimentos, {
        clinicaId: ator.clinicaId,
        pacienteId: nova.pacienteId,
        servicoId: nova.servicoId,
        profissionalId: nova.profissionalId,
        dataSessao: dataFinanceiraNoFuso(nova.inicio, clinica.fusoHorario),
      });
    }
    const movimento = { id: randomUUID(), sequencia: movimentos.length + 1, tipo, sessaoId: id };
    calcularSaldoPacote(contrato, [...movimentos, movimento]);
    const chavePedido = randomUUID(),
      pedidoHash = createHash("sha256")
        .update(JSON.stringify({ origem: "agenda", sessaoId, tipo, destino: id }))
        .digest("hex");
    await tx.movimentoPacote.create({
      data: {
        ...movimento,
        ajusteId: tipo === "devolucao" ? ajusteId : null,
        pacoteId: p!.id,
        clinicaId: ator.clinicaId,
        autorId: ator.id,
        chavePedido,
        pedidoHash,
      },
    });
    try {
      await tx.eventoFinanceiro.create({
        data: {
          clinicaId: ator.clinicaId,
          atorId: ator.id,
          recurso: "pacote",
          registroId: p!.id,
          acao: "aplicar",
          correlacaoId: chavePedido,
        },
      });
    } catch {
      throw new AuditoriaFinanceiraIndisponivel();
    }
  }
  try {
    await anexar(
      ajusteId ? "devolucao" : s.status === "compareceu" ? "consumo" : "liberacao",
      sessaoId,
    );
    if (s.status === "remarcado") {
      if (!novaSessaoId)
        throw new ErroAgenda(409, "SUCESSORA_AUSENTE", "Remarcação exige sessão substituta.");
      await anexar("reserva", novaSessaoId);
    }
  } catch (e) {
    if (e instanceof ConflitoSaldoPacote)
      throw new ErroAgenda(
        409,
        "PACOTE_INELEGIVEL",
        "A remarcação não preserva a cobertura do pacote. Confira a validade e o saldo com o financeiro.",
      );
    throw e;
  }
}
