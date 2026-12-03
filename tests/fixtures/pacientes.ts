export const INSTANTE_FIXO = new Date("2026-11-03T12:00:00.000Z");

export function pacienteFicticio(indice = 1) {
  if (!Number.isInteger(indice) || indice < 1 || indice > 999) {
    throw new Error("Índice de fixture fora do intervalo.");
  }
  return {
    id: `00000000-0000-4000-8000-${String(indice).padStart(12, "0")}`,
    nome: `Paciente Fictício ${String(indice).padStart(3, "0")}`,
    nascimento: "1990-06-15", // Data civil; não converter pelo fuso de execução.
    email: `paciente${indice}@example.invalid`,
    criadoEm: new Date(),
  };
}
