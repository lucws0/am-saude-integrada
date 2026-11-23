import { AcessoNegado } from "./erros";
import { validarEscopo, type Escopo } from "./matriz";
import { CAMPOS, projetarDto } from "./projecoes";
/** Somente projeção autorizada; impede fórmulas de planilha em campos textuais. */
export function exportarCsv(escopo: Escopo, registros: Record<string, unknown>[]) {
  validarEscopo(escopo);
  if (escopo.acao !== "exportar") throw new AcessoNegado();
  const campos = CAMPOS[escopo.recurso];
  function celula(valor: unknown) {
    let texto = valor === null || valor === undefined ? "" : String(valor);
    if (
      typeof valor === "string" &&
      (/^[\s\uFEFF]*[=+@-]/u.test(texto) || /^[\t\r\n]/u.test(texto))
    )
      texto = "'" + texto;
    return `"${texto.replaceAll('"', '""')}"`;
  }
  const linhas = registros.map((registro) => {
    const dto = projetarDto(escopo, registro);
    return campos.map((campo) => celula(dto[campo])).join(";");
  });
  return "\uFEFF" + [campos.map(celula).join(";"), ...linhas].join("\r\n") + "\r\n";
}
