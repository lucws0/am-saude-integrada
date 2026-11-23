import Link from "next/link";
import type { ReactNode } from "react";
export function PaginaAcesso({ children }: { children: ReactNode }) {
  return (
    <div className="pagina-acesso">
      <header className="cabecalho">
        <span className="marca" aria-hidden="true">
          am
        </span>
        <p>AM Saúde Integrada</p>
      </header>
      <main id="conteudo" tabIndex={-1} className="conteudo-recuperacao">
        <section className="painel-acesso">{children}</section>
      </main>
      <footer className="rodape">
        <Link href="/login">Voltar para o login</Link>
        <span>Psicologia e Fisioterapia</span>
      </footer>
    </div>
  );
}
