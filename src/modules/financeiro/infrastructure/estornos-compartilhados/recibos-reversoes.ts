import { PDFDocument, StandardFonts, rgb, type PDFPage } from "pdf-lib";
import type { Prisma } from "../../../../shared/database/generated/prisma/client";
import type { Solicitante } from "../../../../shared/auth/policies/servidor";
import { formatarCentavos } from "../../domain/precos";
export type ReversaoDocumento = {
  id: string;
  alocacaoId: string;
  cobrancaId: string;
  valorCentavos: number;
  criadoEm: string;
};
export async function consultarReversoesDocumento(
  tx: Prisma.TransactionClient,
  ator: Solicitante,
  pagamentoId: string,
) {
  return tx.$queryRaw<
    ReversaoDocumento[]
  >`SELECT id,"alocacaoId","cobrancaId","valorCentavos",to_char("criadoEm" AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') "criadoEm" FROM "ReversaoAlocacaoPagamento" WHERE "clinicaId"=${ator.clinicaId}::uuid AND "pagamentoId"=${pagamentoId}::uuid ORDER BY id`;
}
/** Nova representação de download. Nunca modifica os bytes/hashes persistidos do original. */
export async function anexarDemonstrativoReversoes(
  bytes: Uint8Array,
  reversoes: ReversaoDocumento[],
) {
  if (!reversoes.length) return bytes;
  const pdf = await PDFDocument.load(bytes),
    fonte = await pdf.embedFont(StandardFonts.Helvetica);
  const aviso = "PRÉVIA INTERNA - SEM AUTORIZAÇÃO / SEM VALIDADE FISCAL";
  const pendencia =
    "D-15/D-16 pendentes. Reversão contábil não comprova devolução ou transferência.";
  const margem = 42,
    largura = 595.28,
    altura = 841.89,
    passo = 17,
    fimCorpo = 60;
  // O gerador original reserva rodapé em y=30 e corpo acima de y=60.
  // Nesta representação, os novos avisos ficam abaixo desse rodapé, sem cobrir o original.
  for (const original of pdf.getPages()) {
    const tamanho = Math.min(
      7,
      (original.getWidth() - 2 * margem) / fonte.widthOfTextAtSize(aviso, 1),
    );
    original.drawText(aviso, {
      x: margem,
      y: 15,
      size: tamanho,
      font: fonte,
      color: rgb(0.55, 0, 0),
    });
    original.drawText(pendencia, {
      x: margem,
      y: 5,
      size: Math.min(6, (original.getWidth() - 2 * margem) / fonte.widthOfTextAtSize(pendencia, 1)),
      font: fonte,
    });
  }
  let pagina!: PDFPage;
  let y = altura - 112;
  function novaPagina() {
    pagina = pdf.addPage([largura, altura]);
    pagina.drawText(aviso, {
      x: margem,
      y: altura - 42,
      size: 9,
      font: fonte,
      color: rgb(0.55, 0, 0),
    });
    pagina.drawText("D-15/D-16 pendentes · Emissão não autorizada", {
      x: margem,
      y: altura - 60,
      size: 9,
      font: fonte,
    });
    pagina.drawText("Demonstrativo de reversões por alocação", {
      x: margem,
      y: altura - 82,
      size: 12,
      font: fonte,
    });
    pagina.drawText("Original preservado · Sem comprovação de transferência ou devolução", {
      x: margem,
      y: 30,
      size: 8,
      font: fonte,
    });
    y = altura - 112;
  }
  function linha(texto: string) {
    // Medição pela fonte efetiva, sem cortar identificadores ou invadir margens.
    const linhas: string[] = [];
    let atual = "";
    for (const caractere of texto) {
      if (fonte.widthOfTextAtSize(atual + caractere, 9) > largura - 2 * margem) {
        linhas.push(atual);
        atual = "";
      }
      atual += caractere;
    }
    if (atual) linhas.push(atual);
    for (const parte of linhas) {
      if (y < fimCorpo) novaPagina();
      pagina.drawText(parte, { x: margem, y, size: 9, font: fonte });
      y -= passo;
    }
  }
  novaPagina();
  linha("Somente as alocações abaixo foram afetadas; demais parcelas permanecem originais.");
  for (const r of reversoes) {
    if (y - 4 * passo - 8 < fimCorpo) novaPagina();
    linha(`Evento: ${r.id}`);
    linha(`Alocação: ${r.alocacaoId}`);
    linha(`Cobrança: ${r.cobrancaId}`);
    linha(`Revertido: ${formatarCentavos(r.valorCentavos)} | ${r.criadoEm}`);
    y -= 8;
  }
  pdf.setSubject("Prévia interna com reversões contábeis por alocação; D-15/D-16 pendentes");
  return pdf.save();
}
