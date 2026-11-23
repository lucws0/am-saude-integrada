import { z } from "zod";
export function efeitoCorrecaoCobertura(entrada: unknown) {
  const d = z
    .strictObject({
      anterior: z.enum(["compareceu", "faltou"]),
      destino: z.enum(["compareceu", "faltou", "cancelado"]),
    })
    .refine((d) => d.anterior !== d.destino)
    .parse(entrada);
  return d.destino === "compareceu"
    ? ("restabelecer_cobertura" as const)
    : d.anterior === "compareceu"
      ? ("retirar_cobertura" as const)
      : ("manter_sem_cobertura" as const);
}
