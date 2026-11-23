import { z } from "zod";
import { periodoDashboardSchema } from "./dashboard";
import { contaRelatoriosSchema } from "./conta";
export const tiposRelatorio = ["operacional", "financeiro", "proprio"] as const;
export type TipoRelatorio = (typeof tiposRelatorio)[number];
export const exportarRelatorioSchema = periodoDashboardSchema.safeExtend({
  tipo: z.enum(tiposRelatorio),
  formato: z.enum(["csv", "pdf"]).optional(),
});
export const exportarRelatorioHttpSchema = exportarRelatorioSchema.safeExtend({
  expectedUserId: contaRelatoriosSchema.shape.expectedUserId,
});
export const LIMITE_LINHAS_CSV = 10000;
export const LIMITE_BYTES_CSV = 2097152;
export class LimiteExportacaoRelatorio extends Error {
  constructor() {
    super("O relatório excede o limite de download. Reduza o período.");
  }
}
/** Aspas RFC 4180 + neutralização antes do escape, inclusive prefixos invisíveis. */
export function celulaCsv(valor: string | number): string {
  const texto = String(valor);
  const perigoso =
    /^[\s\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u206f]*[=+@-]/u.test(texto) ||
    /^[\u0000-\u001f\u007f-\u009f]/u.test(texto);
  return `"${(perigoso ? "'" + texto : texto).replaceAll('"', '""')}"`;
}
export function serializarCsv(linhas: readonly (readonly (string | number)[])[]) {
  if (!linhas.length || linhas.length > LIMITE_LINHAS_CSV + 1)
    throw new LimiteExportacaoRelatorio();
  const conteudo =
    "\uFEFF" + linhas.map((linha) => linha.map(celulaCsv).join(";")).join("\r\n") + "\r\n";
  const tamanhoBytes = new TextEncoder().encode(conteudo).byteLength;
  if (tamanhoBytes > LIMITE_BYTES_CSV) throw new LimiteExportacaoRelatorio();
  return { conteudo, tamanhoBytes, linhas: linhas.length - 1 };
}
