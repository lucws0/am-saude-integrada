"use client";
import { Botao } from "@/shared/ui/componentes";
export default function Erro({ reset }: { reset: () => void }) {
  return (
    <main id="conteudo" className="pagina-pacientes">
      <h1>Não foi possível abrir a série</h1>
      <p role="alert">
        Confira seu acesso e tente novamente. Seus agendamentos continuam registrados.
      </p>
      <Botao onClick={reset}>Tentar novamente</Botao>
      <p>
        <a href="/agenda">Voltar à agenda</a>
      </p>
    </main>
  );
}
