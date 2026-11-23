import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import { documentoClinicoSchema, titulosDocumentos } from "../../domain/documentos/contratos";

export class TextoPdfIncompativel extends Error {
  constructor() {
    super("O documento contém caracteres não suportados pela fonte PDF. Revise o texto.");
  }
}
/** Renderizador sem I/O, HTML, links ativos, imagens remotas ou acesso a prontuários. */
export async function gerarPreviaDocumentoClinico(entrada: unknown): Promise<Uint8Array> {
  return renderizar(entrada);
}
export async function gerarDocumentoClinicoEmitido(
  entrada: unknown,
  emissao: { id: string; geradoEm: string; versao: number },
): Promise<Uint8Array> {
  const { z } = await import("zod");
  const d = z
    .strictObject({
      id: z.uuid(),
      geradoEm: z.iso.datetime({ offset: true }),
      versao: z.number().int().positive(),
    })
    .parse(emissao);
  return renderizar(entrada, d);
}
async function renderizar(
  entrada: unknown,
  emissao?: { id: string; geradoEm: string; versao: number },
): Promise<Uint8Array> {
  const d = documentoClinicoSchema.parse(entrada);
  const pdf = await PDFDocument.create();
  pdf.setTitle(titulosDocumentos[d.modelo]);
  pdf.setCreator("AM Saúde Integrada");
  // Metadados deliberadamente sem nome do paciente ou conteúdo assistencial.
  pdf.setCreationDate(new Date(d.emitidoEm));
  const fonte = await pdf.embedFont(StandardFonts.Helvetica);
  const negrito = await pdf.embedFont(StandardFonts.HelveticaBold);
  const largura = 595.28,
    altura = 841.89,
    margem = 48,
    tamanho = 11,
    passo = 16;
  const utilizavel = largura - margem * 2;
  let pagina = pdf.addPage([largura, altura]),
    y = altura - margem;
  function nova() {
    pagina = pdf.addPage([largura, altura]);
    y = altura - margem;
  }
  function linha(t: string, destaque = false) {
    const f = destaque ? negrito : fonte;
    try {
      f.encodeText(t);
    } catch {
      throw new TextoPdfIncompativel();
    }
    if (y < 75) nova();
    pagina.drawText(t, { x: margem, y, size: tamanho, font: f, color: rgb(0.12, 0.2, 0.17) });
    y -= passo;
  }
  function paragrafo(texto: string, destaque = false) {
    const f = destaque ? negrito : fonte;
    for (const trecho of texto.replace(/\r\n?/g, "\n").split("\n")) {
      let atual = "";
      for (const char of trecho) {
        let medida: number;
        try {
          medida = f.widthOfTextAtSize(atual + char, tamanho);
        } catch {
          throw new TextoPdfIncompativel();
        }
        if (medida > utilizavel && atual) {
          linha(atual, destaque);
          atual = "";
        }
        atual += char;
      }
      linha(atual, destaque);
    }
    y -= 6;
  }
  paragrafo(emissao ? "DOCUMENTO PROFISSIONAL" : "PRÉVIA — NÃO EMITIDO", true);
  paragrafo(titulosDocumentos[d.modelo], true);
  paragrafo(d.clinica);
  paragrafo(`Paciente: ${d.paciente}`);
  paragrafo(`Emitente: ${d.emitente} · ${d.conselho} ${d.registroConselho}`);
  const data = new Intl.DateTimeFormat("pt-BR", {
    timeZone: d.fuso,
    dateStyle: "short",
    timeStyle: "short",
  }).format(new Date(d.emitidoEm));
  paragrafo(`Data: ${data} · ${d.fuso}`);
  paragrafo(`Finalidade: ${d.finalidade}`);
  paragrafo(`Destinatário: ${d.destinatario}`);
  paragrafo(d.texto);
  paragrafo(
    emissao
      ? "Conteúdo conferido pelo emitente, preservado na versão de origem."
      : "Conferência profissional obrigatória. Este arquivo é apenas uma prévia de revisão.",
  );
  paragrafo(
    emissao
      ? "Sem assinatura digital. A confirmação de tela não é assinatura digital qualificada."
      : "Sem assinatura digital. A emissão depende de modelo aprovado e confirmação do emitente.",
  );
  if (emissao)
    paragrafo(
      `Gerado em ${new Intl.DateTimeFormat("pt-BR", { timeZone: d.fuso, dateStyle: "short", timeStyle: "short" }).format(new Date(emissao.geradoEm))} · ${d.fuso}`,
    );
  const paginas = pdf.getPages();
  for (const [i, p] of paginas.entries()) {
    p.drawText(
      `${emissao ? `DOCUMENTO · versão ${emissao.versao}` : "PRÉVIA"} · modelo v${d.versaoModelo} · ${i + 1}/${paginas.length}`,
      {
        x: margem,
        y: 35,
        size: 8,
        font: fonte,
      },
    );
    p.drawText(emissao?.id ?? d.id, { x: margem, y: 23, size: 8, font: fonte });
  }
  return pdf.save({ useObjectStreams: false });
}
