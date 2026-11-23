"use client";
export default function Falha({ reset }: { reset: () => void }) {
  return (
    <main id="conteudo" tabIndex={-1}>
      <h1>Conferência indisponível</h1>
      <p role="alert">
        Não foi possível consultar as condições de cobrança. Nenhuma ativação foi confirmada por
        esta tela.
      </p>
      <button onClick={reset}>Consultar novamente</button>
    </main>
  );
}
