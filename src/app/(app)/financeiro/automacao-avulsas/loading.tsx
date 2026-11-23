import { EstadoTela } from "@/shared/ui/componentes";

export default function Carregando() {
  return (
    <main id="conteudo" tabIndex={-1}>
      <EstadoTela
        tipo="carregando"
        titulo="Condições de cobrança avulsa"
        descricao="Consultando condições e diagnóstico global…"
        nivelTitulo={1}
      />
    </main>
  );
}
