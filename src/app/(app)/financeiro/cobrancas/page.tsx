import Link from "next/link";
import { exigirIdentidade } from "@/shared/auth/pagina";
import { carregarCobrancas } from "@/modules/financeiro/infrastructure/pagina";
import { PainelCobrancas } from "./cobrancas";
import "@/app/login/acesso.css";
import "../../pacientes/pacientes.css";
import "../precos/precos.css";
import "./cobrancas.css";
export const dynamic = "force-dynamic";
export const metadata = {
  title: "Cobranças | AM Saúde Integrada",
  robots: { index: false, follow: false },
};
export default async function Pagina() {
  const inicial = await carregarCobrancas(await exigirIdentidade());
  return (
    <div className="pagina-pacientes pagina-cobrancas">
      <header className="cabecalho">
        <span className="marca" aria-hidden="true">
          am
        </span>
        <p>AM Saúde Integrada</p>
        <nav aria-label="Navegação financeira">
          <Link data-sair-cobrancas href="/acesso">
            Minha conta
          </Link>
          <Link data-sair-cobrancas href="/financeiro/inadimplencia">
            Inadimplência
          </Link>
          <Link data-sair-cobrancas href="/financeiro/recebimentos">
            Recebimentos
          </Link>
          <Link data-sair-cobrancas href="/financeiro/precos">
            Preços e repasses
          </Link>
        </nav>
      </header>
      <main id="conteudo" tabIndex={-1}>
        <p className="especialidades">Gestão financeira</p>
        <h1>Cobranças</h1>
        <p className="intro-pacientes">
          Emita cobranças de serviços e acompanhe os valores a receber. A emissão não confirma
          pagamento nem altera agendamentos.
        </p>
        <PainelCobrancas inicial={inicial} />
      </main>
      <footer className="rodape">AM Saúde Integrada · Financeiro</footer>
    </div>
  );
}
