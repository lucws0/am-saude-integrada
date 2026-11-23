import { PDFDocument, StandardFonts } from "pdf-lib";
import {
  LIMITE_BYTES_CSV,
  LIMITE_LINHAS_CSV,
  LimiteExportacaoRelatorio,
} from "../domain/exportacao";
export class TextoRelatorioPdfIncompativel extends Error {}
export function formatarCentavosPdf(valor: string) {
  const inteiro = BigInt(valor.replace(/^'/, ""));
  const abs = inteiro < 0n ? -inteiro : inteiro;
  return `${inteiro < 0n ? "-" : ""}R$ ${(abs / 100n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ".")},${(abs % 100n).toString().padStart(2, "0")}`;
}
/** Recebe somente as linhas agregadas já autorizadas; não consulta pacientes/prontuários. */
export async function renderizarRelatorioPdf(linhas: readonly (readonly (string | number)[])[]) {
  if (linhas.length < 2 || linhas.length > LIMITE_LINHAS_CSV + 1)
    throw new LimiteExportacaoRelatorio();
  const pdf = await PDFDocument.create();
  pdf.setTitle("Relatório gerencial — AM Saúde Integrada");
  pdf.setCreator("AM Saúde Integrada");
  const fonte = await pdf.embedFont(StandardFonts.Helvetica);
  const negrito = await pdf.embedFont(StandardFonts.HelveticaBold);
  const dados = linhas[1];
  let pagina = pdf.addPage([595.28, 841.89]),
    y = 790;
  function escrever(texto: string, destaque = false) {
    const f = destaque ? negrito : fonte;
    // Rejeita caracteres incompatíveis em vez de omitir ou alterar nomes silenciosamente.
    try {
      f.encodeText(texto);
    } catch {
      throw new TextoRelatorioPdfIncompativel();
    }
    let atual = "";
    for (const letra of texto) {
      if (f.widthOfTextAtSize(atual + letra, 10) > 495) {
        linha(atual, destaque);
        atual = "";
      }
      atual += letra;
    }
    linha(atual, destaque);
  }
  function cabecalho() {
    escrever("AM Saúde Integrada — Relatório gerencial", true);
    escrever(`Período: ${dados[5]} a ${dados[6]} | Fuso: ${dados[7]}`);
    escrever(`Escopo: ${dados[8]} | Gerado em: ${dados[9]}`);
    escrever("Indicadores agregados. Valores indisponíveis são apresentados como sem base.");
    y -= 10;
  }
  function linha(texto: string, destaque: boolean) {
    if (y < 65) {
      if (pdf.getPageCount() >= 200) throw new LimiteExportacaoRelatorio();
      pagina = pdf.addPage([595.28, 841.89]);
      y = 790;
      cabecalho();
    }
    pagina.drawText(texto, { x: 50, y, size: 10, font: destaque ? negrito : fonte });
    y -= 15;
  }
  cabecalho();
  for (const r of linhas.slice(1)) {
    let valor = String(r[1]);
    if (r[2] === "centavos_texto") {
      valor = formatarCentavosPdf(valor);
    } else valor += ` ${r[2]}`;
    escrever(`${String(r[0]).replaceAll("_", " ")}: ${valor}`, true);
    if (r[4]) escrever(`Profissional: ${r[4]} (${r[3]})`);
    y -= 5;
  }
  const paginas = pdf.getPages();
  paginas.forEach((p, i) =>
    p.drawText(`Uso gerencial | Página ${i + 1} de ${paginas.length}`, {
      x: 50,
      y: 35,
      size: 9,
      font: fonte,
    }),
  );
  const conteudo = Buffer.from(await pdf.save());
  if (conteudo.byteLength > LIMITE_BYTES_CSV) throw new LimiteExportacaoRelatorio();
  return { conteudo, tamanhoBytes: conteudo.byteLength, linhas: linhas.length - 1 };
}
