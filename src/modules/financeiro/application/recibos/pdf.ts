import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import { projetarModeloRecibo } from "../../domain/recibos/modelo";
import { formatarCentavos } from "../../domain/precos";
import { exigirModeloReciboSuportado } from "../../domain/recibos/liberacao";

/** Falha explícita: nunca substitui caracteres de identidades ou referências. */
export class TextoReciboPdfNaoSuportado extends Error {
  constructor() {
    super("Texto do recibo contém caractere Unicode ou controle não suportado pela fonte padrão.");
    this.name = "TextoReciboPdfNaoSuportado";
  }
}

/** Gera somente prévia técnica em memória; não numera, persiste ou autoriza emissão. */
export async function gerarPdfRecibo(entrada: unknown): Promise<Uint8Array> {
  const modelo = projetarModeloRecibo(entrada);
  const o = modelo.original;
  exigirModeloReciboSuportado(o);
  const pdf = await PDFDocument.create();
  const fonte = await pdf.embedFont(StandardFonts.Helvetica);
  const negrito = await pdf.embedFont(StandardFonts.HelveticaBold);
  // NFC conserva o português decomposto. Outros alfabetos/controles falham sem perdas.
  function texto(valor: string): string {
    const normalizado = valor.normalize("NFC");
    if (/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(normalizado)) throw new TextoReciboPdfNaoSuportado();
    try {
      fonte.encodeText(normalizado);
      negrito.encodeText(normalizado);
    } catch {
      throw new TextoReciboPdfNaoSuportado();
    }
    return normalizado;
  }
  // Valida também referências documentais que não apareçam no cabeçalho.
  function validarTextos(valor: unknown): void {
    if (typeof valor === "string") texto(valor);
    else if (valor !== null && typeof valor === "object")
      for (const filho of Object.values(valor)) validarTextos(filho);
  }
  validarTextos(modelo);
  const aviso = "PRÉVIA INTERNA - SEM AUTORIZAÇÃO / SEM VALIDADE FISCAL";
  const situacao = modelo.invalidacao ? "INVALIDADO POR ESTORNO" : "Sem estorno informado";
  pdf.setTitle(`${aviso} - ${o.origem.referencia}`);
  pdf.setSubject(`Recibo financeiro interno; D-16 pendente de validação; ${situacao}`);
  pdf.setCreator("Gerador técnico de prévia interna de recibo");
  pdf.setProducer("pdf-lib");
  pdf.setKeywords([
    "prévia interna",
    "sem autorização",
    "sem validade fiscal",
    o.origem.referencia,
  ]);
  // Datas documentais explícitas, sem depender do relógio da execução.
  pdf.setCreationDate(new Date(o.emitidoEm));
  pdf.setModificationDate(new Date(modelo.invalidacao?.criadoEm ?? o.emitidoEm));

  const largura = 595.28,
    altura = 841.89,
    margem = 42,
    tamanho = 10,
    passo = 15;
  let pagina = novaPagina();
  let y = altura - 112;
  function novaPagina() {
    const p = pdf.addPage([largura, altura]);
    p.drawText(aviso, {
      x: margem,
      y: altura - 42,
      size: 11,
      font: negrito,
      color: rgb(0.65, 0, 0),
    });
    p.drawText(o.origem.referencia, { x: margem, y: altura - 61, size: 12, font: negrito });
    p.drawText(situacao, {
      x: margem,
      y: altura - 79,
      size: 11,
      font: negrito,
      color: rgb(0.65, 0, 0),
    });
    return p;
  }
  function linha(conteudo: string, forte = false) {
    const f = forte ? negrito : fonte;
    const limite = largura - 2 * margem;
    // Quebra inclusive tokens sem espaços, sem truncar nomes, IDs ou quantias.
    const palavras = texto(conteudo).split(" ");
    let atual = "";
    function imprimir() {
      if (y < 58) {
        pagina = novaPagina();
        y = altura - 112;
      }
      pagina.drawText(atual, { x: margem, y, size: tamanho, font: f });
      y -= passo;
      atual = "";
    }
    for (const palavra of palavras) {
      const candidato = atual ? `${atual} ${palavra}` : palavra;
      if (f.widthOfTextAtSize(candidato, tamanho) <= limite) {
        atual = candidato;
        continue;
      }
      if (atual) imprimir();
      for (const caractere of palavra) {
        if (f.widthOfTextAtSize(atual + caractere, tamanho) > limite) imprimir();
        atual += caractere;
      }
    }
    if (atual) imprimir();
  }
  function instante(iso: string) {
    return `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)} ${iso.slice(11, -1)} UTC`;
  }
  linha("Recibo financeiro interno - proposta documental", true);
  linha("D-16 pendente de validação. Emissão não autorizada. Cobertura fiscal: não.");
  linha(`Modelo versão ${o.modelo.versao}; proposta: ${o.modelo.referenciaValidacaoProposta}`);
  linha(`Data declarada do original: ${instante(o.emitidoEm)}`);
  linha(`Clínica (identidade de origem): ${o.origem.clinicaId}`);
  linha(`Recibo: ${o.origem.reciboId}`);
  linha(`Emitente declarado (${o.emitente.tipo}): ${o.emitente.nome}`, true);
  linha(`Fonte documental do emitente: ${o.emitente.referenciaFonte}`);
  linha(`Pagador declarado (${o.pagador.tipo}): ${o.pagador.nome}`, true);
  linha(`Fonte documental do pagador: ${o.pagador.referenciaFonte}`);
  linha(`Pagamento: ${o.pagamento.id}`);
  linha(`Recebido em: ${instante(o.pagamento.recebidoEm)}; método: ${o.pagamento.metodo}`);
  linha(`Total recebido: ${formatarCentavos(o.pagamento.valorCentavos)}`, true);
  if (modelo.invalidacao) {
    linha(
      `Estorno: ${modelo.invalidacao.id}; registrado em ${instante(modelo.invalidacao.criadoEm)}`,
      true,
    );
    linha("O estorno invalida esta representação; o conteúdo original foi preservado.");
  }
  for (const [indice, a] of o.alocacoes.entries()) {
    linha(`Alocação ${indice + 1}: ${formatarCentavos(a.valorCentavos)}`, true);
    linha(`Identidade da alocação: ${a.alocacaoId}`);
    linha(`Cobrança: ${a.cobrancaId}`);
    linha(`Beneficiário: ${a.beneficiario.nome} (${a.beneficiario.pacienteId})`);
    linha(`Fonte dos vínculos profissionais: ${a.fonteProfissionais.referenciaFonte}`);
    linha("Profissionais vinculados à cobrança (sem rateio de valores):", true);
    for (const p of a.profissionais) linha(`${p.nome} (${p.profissionalId})`);
  }
  linha("As declarações e vínculos não comprovam atendimento, aprovação ou obrigação fiscal.");
  const paginas = pdf.getPages();
  for (const [i, p] of paginas.entries()) {
    p.drawText(`Página ${i + 1} de ${paginas.length} - ${o.origem.referencia}`, {
      x: margem,
      y: 30,
      size: 9,
      font: fonte,
    });
  }
  return pdf.save();
}
