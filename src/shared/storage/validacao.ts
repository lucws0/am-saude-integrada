import sharp from "sharp";
import { PDFDict, PDFDocument } from "pdf-lib";

export class AnexoInvalido extends Error {
  constructor() {
    super("Arquivo inválido. Envie PDF, JPEG ou PNG dentro do limite permitido.");
  }
}
export const MAX_ANEXO = 10 * 1024 * 1024;
export type MimeAnexo = "application/pdf" | "image/jpeg" | "image/png";
export function limiteUpload(valor: string | undefined) {
  const limite = valor === undefined || valor === "" ? MAX_ANEXO : Number(valor);
  if (!Number.isSafeInteger(limite) || limite < 1 || limite > MAX_ANEXO) throw new AnexoInvalido();
  return limite;
}
export async function lerLimitado(
  origem: AsyncIterable<Uint8Array>,
  limite: number,
): Promise<Buffer> {
  if (!Number.isSafeInteger(limite) || limite < 1 || limite > 15 * 1024 * 1024)
    throw new AnexoInvalido();
  const partes: Buffer[] = [];
  let total = 0;
  for await (const parte of origem) {
    if (!(parte instanceof Uint8Array)) throw new AnexoInvalido();
    total += parte.byteLength;
    if (total > limite) throw new AnexoInvalido();
    partes.push(Buffer.from(parte));
  }
  if (!total) throw new AnexoInvalido();
  return Buffer.concat(partes, total);
}
export async function validarArquivo(bytes: Buffer, declarado: string): Promise<MimeAnexo> {
  try {
    let mime: MimeAnexo;
    if (bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])))
      mime = "image/png";
    else if (bytes.subarray(0, 3).equals(Buffer.from([255, 216, 255]))) mime = "image/jpeg";
    else if (/^%PDF-1\.[0-9]/.test(bytes.subarray(0, 8).toString("ascii")))
      mime = "application/pdf";
    else throw new Error();
    if (declarado !== mime) throw new Error();
    if (mime === "application/pdf") {
      if (!/%%EOF\s*$/.test(bytes.subarray(-1024).toString("latin1"))) throw new Error();
      const pdf = await PDFDocument.load(bytes, {
        throwOnInvalidObject: true,
        updateMetadata: false,
      });
      if (pdf.getPageCount() < 1 || pdf.getPageCount() > 1000) throw new Error();
      const bloqueados = new Set([
        "/JS",
        "/JavaScript",
        "/Launch",
        "/EmbeddedFiles",
        "/RichMedia",
        "/OpenAction",
        "/AA",
      ]);
      for (const [, objeto] of pdf.context.enumerateIndirectObjects()) {
        if (objeto instanceof PDFDict && objeto.keys().some((k) => bloqueados.has(k.toString())))
          throw new Error();
      }
    } else {
      const imagem = sharp(bytes, {
        limitInputPixels: 16_000_000,
        failOn: "warning",
        animated: false,
      });
      const meta = await imagem.metadata();
      if (meta.format !== (mime === "image/png" ? "png" : "jpeg") || (meta.pages ?? 1) !== 1)
        throw new Error();
      await imagem.timeout({ seconds: 5 }).raw().toBuffer();
    }
    return mime;
  } catch {
    throw new AnexoInvalido();
  }
}
