"use client";
import { Botao, EstadoTela } from "@/shared/ui/componentes";

export default function Erro({ retry }: { retry: () => void }) {
  return (
    <main id="conteudo" tabIndex={-1}>
      <EstadoTela
        tipo="erro"
        titulo="Não foi possível abrir a série"
        descricao="Confira seu acesso e tente novamente. Seus agendamentos continuam registrados."
        nivelTitulo={1}
        acao={
          <>
            <Botao aparencia="secundario" onClick={retry}>
              Tentar novamente
            </Botao>
            <a className="ui-botao ui-botao--discreto" href="/agenda">
              Voltar à agenda
            </a>
          </>
        }
      />
    </main>
  );
}
