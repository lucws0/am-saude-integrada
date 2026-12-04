import Link from "next/link";
import { exigirIdentidade } from "@/shared/auth/pagina";
import { carregarRecebimentos } from "@/modules/financeiro/infrastructure/recebimentos-pagina";
import { PainelRecebimentos } from "./recebimentos";
import "@/app/login/acesso.css";
import "../../pacientes/pacientes.css";
import "../precos/precos.css";
import "../rotina.css";
import "./recebimentos.css";
export const dynamic = "force-dynamic";
export const metadata = {
  title: "Recebimentos | AM Saúde Integrada",
  robots: { index: false, follow: false },
};
export default async function Pagina() {
  const inicial = await carregarRecebimentos(await exigirIdentidade());
  return (
    <div className="pagina-pacientes pagina-financeira pagina-recebimentos">
      <main id="conteudo" tabIndex={-1}>
        <nav className="acoes-pagina" aria-label="Atalhos da página">
          <Link href="/financeiro/recibos">Prévias de recibos</Link>
          <Link id="sair-recebimentos" href="/acesso">
            Minha conta
          </Link>
        </nav>
        <header className="cabecalho-financeiro">
          <p className="especialidades">Controle de recebimentos</p>
          <h1>Recebimentos</h1>
          <p className="intro-pacientes">
            Registre os valores recebidos e suas alocações nas cobranças. Este registro manual não
            inicia transferências bancárias.
          </p>
        </header>
        <PainelRecebimentos inicial={inicial} />
      </main>
    </div>
  );
}
