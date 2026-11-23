import Link from "next/link";
import { exigirIdentidade } from "@/shared/auth/pagina";
import { carregarPacotes } from "@/modules/financeiro/infrastructure/pacotes-pagina";
import { PainelPacotes } from "./pacotes";
import "../../login/acesso.css";
import "../../pacientes/pacientes.css";
import "../precos/precos.css";
import "./pacotes.css";
export const dynamic = "force-dynamic";
export const metadata = {
  title: "Pacotes | AM Saúde Integrada",
  robots: { index: false, follow: false },
};
export default async function Pagina() {
  const inicial = await carregarPacotes(await exigirIdentidade());
  return (
    <div className="pagina-pacientes pagina-pacotes">
      <header className="cabecalho">
        <span className="marca" aria-hidden="true">
          am
        </span>
        <p>AM Saúde Integrada</p>
        <nav aria-label="Navegação financeira">
          <Link data-sair-pacotes href="/acesso">
            Minha conta
          </Link>
          <Link data-sair-pacotes href="/financeiro/recebimentos">
            Recebimentos
          </Link>
          <Link data-sair-pacotes href="/financeiro/cobrancas">
            Cobranças
          </Link>
        </nav>
      </header>
      <main id="conteudo" tabIndex={-1}>
        <p className="especialidades">Sessões contratadas</p>
        <h1>Pacotes</h1>
        <p className="intro-pacientes">
          Venda sessões em conjunto e acompanhe o crédito, as reservas e o uso de cada paciente.
        </p>
        <PainelPacotes inicial={inicial} />
      </main>
      <footer className="rodape">AM Saúde Integrada · Pacotes</footer>
    </div>
  );
}
