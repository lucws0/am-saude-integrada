import Link from "next/link";
import { exigirIdentidade } from "@/shared/auth/pagina";
import { carregarCobrancas } from "@/modules/financeiro/infrastructure/pagina";
import { PainelCobrancas } from "./cobrancas";
import "@/app/login/acesso.css";
import "../../pacientes/pacientes.css";
import "../precos/precos.css";
import "../rotina.css";
import "./cobrancas.css";
export const dynamic = "force-dynamic";
export const metadata = {
  title: "Cobranças | AM Saúde Integrada",
  robots: { index: false, follow: false },
};
export default async function Pagina() {
  const inicial = await carregarCobrancas(await exigirIdentidade());
  return (
    <div className="pagina-pacientes pagina-financeira pagina-cobrancas">
      <main id="conteudo" tabIndex={-1}>
        <nav className="acoes-pagina" aria-label="Atalhos da página">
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
        <header className="cabecalho-financeiro">
          <p className="especialidades">Gestão financeira</p>
          <h1>Cobranças</h1>
          <p className="intro-pacientes">
            Emita cobranças de serviços e acompanhe os valores a receber. A emissão não confirma
            pagamento nem altera agendamentos.
          </p>
        </header>
        <PainelCobrancas inicial={inicial} />
      </main>
    </div>
  );
}
