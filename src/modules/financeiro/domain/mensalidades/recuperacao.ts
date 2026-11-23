import { z } from "zod";
import {
  competenciaMensalSchema,
  contratoMensalidadeSchema,
  projetarCompetenciaMensalidade,
  ConflitoMensalidade,
} from "./contrato";
const numeroMes = (m: string) => Number(m.slice(0, 4)) * 12 + Number(m.slice(5, 7)) - 1;
const textoMes = (n: number) =>
  `${String(Math.floor(n / 12)).padStart(4, "0")}-${String((n % 12) + 1).padStart(2, "0")}`;
/** Plano limitado. O chamador deriva ateCompetencia do relógio/fuso do servidor. */
export function planejarRecuperacaoMensalidades(entrada: unknown) {
  const d = z
    .strictObject({
      contrato: contratoMensalidadeSchema,
      encerramentoEm: z.iso.date().nullable(),
      ateCompetencia: competenciaMensalSchema,
      depois: competenciaMensalSchema.optional(),
      limite: z.number().int().min(1).max(12).default(12),
    })
    .parse(entrada);
  // Também valida encerramento histórico, mesmo em intervalo vazio.
  projetarCompetenciaMensalidade({
    contrato: d.contrato,
    encerramentoEm: d.encerramentoEm,
    competencia: d.contrato.iniciaEm.slice(0, 7),
  });
  if (
    d.depois &&
    (d.depois < d.contrato.iniciaEm.slice(0, 7) ||
      d.depois > d.ateCompetencia ||
      (d.contrato.terminaEm && d.depois > d.contrato.terminaEm.slice(0, 7)))
  )
    throw new ConflitoMensalidade("Cursor de recuperação fora do contrato ou período consultado.");
  let fim = d.ateCompetencia;
  for (const limite of [d.contrato.terminaEm, d.encerramentoEm])
    if (limite && limite.slice(0, 7) < fim) fim = limite.slice(0, 7);
  const inicio = Math.max(
      numeroMes(d.contrato.iniciaEm.slice(0, 7)),
      d.depois ? numeroMes(d.depois) + 1 : 0,
    ),
    ultimo = numeroMes(fim);
  const competencias: string[] = [];
  for (let mes = inicio; mes <= ultimo && competencias.length < d.limite; mes++)
    competencias.push(textoMes(mes));
  return {
    competencias,
    proximo:
      competencias.length && numeroMes(competencias.at(-1)!) < ultimo ? competencias.at(-1)! : null,
  };
}
