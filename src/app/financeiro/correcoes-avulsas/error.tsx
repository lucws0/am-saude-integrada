"use client";
import { Botao } from "@/shared/ui/componentes";
export default function Erro({ reset }: { reset: () => void }) {
  return (
    <main className="grade-acesso">
      <h1>Conferência indisponível</h1>
      <p role="alert">Não foi possível carregar os dados. Tente novamente.</p>
      <Botao onClick={reset}>Tentar novamente</Botao>
    </main>
  );
}
