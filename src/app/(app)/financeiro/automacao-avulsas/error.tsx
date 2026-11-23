"use client";
import { EstadoTela } from "@/shared/ui/componentes";

export default function Falha({ retry }: { retry: () => void }) {
  return (
    <main id="conteudo" tabIndex={-1}>
      <EstadoTela
        tipo="erro"
        titulo="Conferência indisponível"
        descricao="Não foi possível consultar as condições de cobrança. Nenhuma ativação foi confirmada por esta tela."
        rotuloAcao="Consultar novamente"
        aoRecuperar={retry}
        nivelTitulo={1}
      />
    </main>
  );
}
