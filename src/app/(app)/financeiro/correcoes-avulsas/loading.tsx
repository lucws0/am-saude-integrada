import { EstadoTela } from "@/shared/ui/componentes";

export default function Carregando() {
  return (
    <main id="conteudo" tabIndex={-1}>
      <EstadoTela
        tipo="carregando"
        titulo="Conferência de sessões avulsas"
        descricao="Carregando a conferência avulsa…"
        nivelTitulo={1}
      />
    </main>
  );
}
