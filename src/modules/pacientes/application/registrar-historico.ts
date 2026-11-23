import type { Prisma } from "../../../shared/database/generated/prisma/client";
import { eventoHistoricoSchema } from "../domain/arquivos-historico";
import { ErroComplemento } from "./representacao";
/** Deve ser chamado na mesma transação do evento de negócio. Não fabrica sessões ou cobranças. */
export async function registrarHistoricoPaciente(tx: Prisma.TransactionClient, entrada: unknown) {
  const d = eventoHistoricoSchema.parse(entrada);
  const paciente = await tx.paciente.findFirst({
    where: { id: d.pacienteId, clinicaId: d.clinicaId },
    select: { id: true },
  });
  if (!paciente)
    throw new ErroComplemento("HISTORICO_INVALIDO", "Paciente do evento não encontrado.");
  if (
    d.origem === "agenda" &&
    !(await tx.profissional.findFirst({
      where: { id: d.profissionalId, clinicaId: d.clinicaId },
      select: { id: true },
    }))
  )
    throw new ErroComplemento("HISTORICO_INVALIDO", "Profissional do evento não encontrado.");
  const data = {
    ...d,
    profissionalId: d.origem === "agenda" ? d.profissionalId : null,
    ocorridoEm: new Date(d.ocorridoEm),
  };
  // Nunca fazer UPDATE em conflito: a projeção é imutável e a repetição precisa ser idêntica.
  await tx.eventoHistoricoPaciente.createMany({ data: [data], skipDuplicates: true });
  const salvo = await tx.eventoHistoricoPaciente.findUniqueOrThrow({
    where: { origem_eventoOrigemId: { origem: d.origem, eventoOrigemId: d.eventoOrigemId } },
  });
  if (
    Object.entries(data).some(([k, v]) => {
      const atual = salvo[k as keyof typeof salvo];
      return v instanceof Date
        ? !(atual instanceof Date) || v.getTime() !== atual.getTime()
        : atual !== v;
    })
  )
    throw new ErroComplemento(
      "HISTORICO_DIVERGENTE",
      "Evento de origem já registrado com outros dados.",
    );
  return { id: salvo.id };
}
