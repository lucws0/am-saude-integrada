import Link from "next/link";
import { exigirIdentidade } from "@/shared/auth/pagina";
import { carregarMensalidades } from "@/modules/financeiro/infrastructure/mensalidades-pagina";
import { PainelMensalidades } from "./mensalidades";
import "@/app/login/acesso.css";
import "../../pacientes/pacientes.css";
import "../precos/precos.css";
import "../pacotes/pacotes.css";
import "../rotina.css";
import "./mensalidades.css";
export const dynamic = "force-dynamic";
export const metadata = {
  title: "Mensalidades | AM Saúde Integrada",
  robots: { index: false, follow: false },
};
export default async function Pagina() {
  const inicial = await carregarMensalidades(await exigirIdentidade());
  return (
    <div className="pagina-pacientes pagina-financeira pagina-pacotes">
      <main id="conteudo" tabIndex={-1}>
        <nav className="acoes-pagina" aria-label="Atalhos da página">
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
        <header className="cabecalho-financeiro">
          <p className="especialidades">Psicoterapia por mês</p>
          <h1>Mensalidades</h1>
          <p className="intro-pacientes">
            Cadastre as condições mensais e acompanhe a vigência de cada contrato.
          </p>
        </header>
        <PainelMensalidades inicial={inicial} />
      </main>
    </div>
  );
}
