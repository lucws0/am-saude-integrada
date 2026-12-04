import Link from "next/link";
import { exigirIdentidade } from "@/shared/auth/pagina";
import { exigirAcessoRepasses } from "@/modules/financeiro/infrastructure/repasses-pagina";
import { podeAdministrarPacotes } from "@/modules/financeiro/infrastructure/composicoes-pacotes-http";
import { PainelPacotes } from "./painel";
import "@/app/login/acesso.css";
import "../../../pacientes/pacientes.css";
import "../../rotina.css";
import "../repasses.css";
import "./pacotes.css";
export const dynamic = "force-dynamic";
export const metadata = {
  title: "Rateio de pacotes | AM Saúde Integrada",
  robots: { index: false, follow: false },
};
export default async function Pagina() {
  const ator = await exigirIdentidade();
  await exigirAcessoRepasses(ator);
  const admin = await podeAdministrarPacotes(ator);
  return (
    <div className="pagina-pacientes pagina-financeira pagina-repasses">
      <main id="conteudo" tabIndex={-1}>
        <nav className="acoes-pagina" aria-label="Atalhos da página">
          <Link href="/financeiro/repasses/liquidacoes">Liquidar repasses</Link>
        </nav>
        <header className="cabecalho-financeiro">
          <p className="especialidades">Financeiro · Rateio de pacotes</p>
          <h1>Conferir e apurar pacote</h1>
          <p className="intro-pacientes">
            Confira as fontes, declare cada slot e aprove a composição. Depois, apure a posição para
            disponibilizar o saldo profissional na liquidação existente.
          </p>
        </header>
        <PainelPacotes usuarioId={ator.id} admin={admin} />
      </main>
    </div>
  );
}
