import Link from "next/link";
import { notFound } from "next/navigation";
import { exigirIdentidade } from "@/shared/auth/pagina";
import { podeGerirFinanceiro } from "@/modules/financeiro/infrastructure/pagina";
import { PainelInadimplencia } from "./inadimplencia";
import "@/app/login/acesso.css";
import "../../pacientes/pacientes.css";
import "../precos/precos.css";
import "../cobrancas/cobrancas.css";
import "./inadimplencia.css";

export const dynamic = "force-dynamic";
export const metadata = {
  title: "Inadimplência | AM Saúde Integrada",
  robots: { index: false, follow: false },
};

export default async function Pagina() {
  if (!(await podeGerirFinanceiro(await exigirIdentidade()))) notFound();
  return (
    <div className="pagina-pacientes pagina-cobrancas">
      <header className="cabecalho">
        <span className="marca" aria-hidden="true">
          am
        </span>
        <p>AM Saúde Integrada</p>
        <nav aria-label="Navegação financeira">
          <Link href="/acesso">Minha conta</Link>
          <Link href="/financeiro/cobrancas">Cobranças</Link>
          <Link href="/financeiro/recebimentos">Recebimentos</Link>
        </nav>
      </header>
      <main id="conteudo" tabIndex={-1}>
        <p className="especialidades">Gestão financeira</p>
        <h1>Inadimplência</h1>
        <p className="intro-pacientes">
          Acompanhe cobranças vencidas com saldo a receber. Valores e dias de atraso são conferidos
          pelo servidor no fuso da clínica.
        </p>
        <PainelInadimplencia />
      </main>
      <footer className="rodape">AM Saúde Integrada · Financeiro</footer>
    </div>
  );
}
