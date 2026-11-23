"use client";
import Link from "next/link";
import { Botao, EstadoTela } from "@/shared/ui/componentes";

export default function Erro({ retry }: { retry: () => void }) {
  return (
    <main id="conteudo" tabIndex={-1}>
      <EstadoTela
        tipo="erro"
        titulo="Conferência indisponível"
        descricao="Não foi possível consultar as correções mensais. Tente novamente ou volte à sua conta."
        nivelTitulo={1}
        acao={
          <>
            <Botao aparencia="secundario" onClick={retry}>
              Tentar novamente
            </Botao>
            <Link className="ui-botao ui-botao--discreto" href="/acesso">
              Minha conta
            </Link>
          </>
        }
      />
    </main>
  );
}
