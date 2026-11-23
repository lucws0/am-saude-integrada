import Link from "next/link";
import { EstadoTela } from "@/shared/ui/componentes";

export default function NaoEncontrado() {
  return (
    <main id="conteudo" tabIndex={-1}>
      <EstadoTela
        tipo="negado"
        titulo="Conferência não disponível"
        descricao="Confira seu acesso administrativo e o contrato selecionado."
        nivelTitulo={1}
        acao={
          <Link className="ui-botao ui-botao--secundario" href="/acesso">
            Voltar à minha conta
          </Link>
        }
      />
    </main>
  );
}
