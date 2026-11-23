import Link from "next/link";
import { exigirIdentidade } from "@/shared/auth/pagina";
import { exigirAcessoRepasses } from "@/modules/financeiro/infrastructure/repasses-pagina";
import { podeAdministrarPacotes } from "@/modules/financeiro/infrastructure/composicoes-pacotes-http";
import { PainelPacotes } from "./painel";
import "../../../login/acesso.css";
import "../../../pacientes/pacientes.css";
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
    <div className="pagina-pacientes pagina-repasses">
      <header className="cabecalho">
        <span className="marca" aria-hidden="true">
          am
        </span>
        <p>AM Saúde Integrada</p>
        <nav aria-label="Navegação financeira">
          <Link href="/financeiro/repasses">Repasses</Link>
          <Link href="/financeiro/cobrancas">Cobranças</Link>
          <Link href="/financeiro/repasses/liquidacoes">Liquidar repasses</Link>
        </nav>
      </header>
      <main id="conteudo" tabIndex={-1}>
        <p className="especialidades">Financeiro · Rateio de pacotes</p>
        <h1>Conferir e apurar pacote</h1>
        <p className="intro-pacientes">
          Confira as fontes, declare cada slot e aprove a composição. Depois, apure a posição para
          disponibilizar o saldo profissional na liquidação existente.
        </p>
        <PainelPacotes usuarioId={ator.id} admin={admin} />
      </main>
      <footer className="rodape">AM Saúde Integrada · Gestão financeira</footer>
    </div>
  );
}
