"use client";
import Link from "next/link";
import { Botao } from "@/shared/ui/componentes";
export default function Erro({ reset }: { reset: () => void }) {
  return (
    <main id="conteudo" tabIndex={-1}>
      <h1>Conferência indisponível</h1>
      <p role="alert">
        Não foi possível consultar as correções mensais. Tente novamente ou volte à sua conta.
      </p>
      <Botao onClick={reset}>Tentar novamente</Botao>
      <p>
        <Link href="/acesso">Minha conta</Link>
      </p>
    </main>
  );
}
