import Link from "next/link";
import { exigirIdentidade } from "@/shared/auth/pagina";
import { carregarMensalidades } from "@/modules/financeiro/infrastructure/mensalidades-pagina";
import { PainelMensalidades } from "./mensalidades";
import "../../login/acesso.css";
import "../../pacientes/pacientes.css";
import "../precos/precos.css";
import "../pacotes/pacotes.css";
import "./mensalidades.css";
export const dynamic = "force-dynamic";
export const metadata = {
  title: "Mensalidades | AM Saúde Integrada",
  robots: { index: false, follow: false },
};
export default async function Pagina() {
  const inicial = await carregarMensalidades(await exigirIdentidade());
  return (
    <div className="pagina-pacientes pagina-pacotes">
      <header className="cabecalho">
        <span className="marca" aria-hidden="true">
          am
        </span>
        <p>AM Saúde Integrada</p>
        <nav aria-label="Navegação financeira">
          <Link data-sair-mensalidades href="/acesso">
            Minha conta
          </Link>
          <Link data-sair-mensalidades href="/financeiro/pacotes">
            Pacotes
          </Link>
          <Link data-sair-mensalidades href="/financeiro/cobrancas">
            Cobranças
          </Link>
        </nav>
      </header>
      <main id="conteudo" tabIndex={-1}>
        <p className="especialidades">Psicoterapia por mês</p>
        <h1>Mensalidades</h1>
        <p className="intro-pacientes">
          Cadastre as condições mensais e acompanhe a vigência de cada contrato.
        </p>
        <PainelMensalidades inicial={inicial} />
      </main>
      <footer className="rodape">AM Saúde Integrada · Mensalidades</footer>
    </div>
  );
}
