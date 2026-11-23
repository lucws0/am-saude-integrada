"use client";
import { EstadoTela } from "@/shared/ui/componentes";

export default function Erro({ retry }: { retry: () => void }) {
  return (
    <main id="conteudo" tabIndex={-1}>
      <EstadoTela
        tipo="erro"
        titulo="Conferência indisponível"
        descricao="Não foi possível carregar os dados. Tente novamente."
        aoRecuperar={retry}
        nivelTitulo={1}
      />
    </main>
  );
}
