import Link from "next/link";
import { exigirIdentidade } from "@/shared/auth/pagina";
import { carregarPrecos } from "@/modules/financeiro/infrastructure/pagina";
import { PainelPrecos } from "./precos";
import "@/app/login/acesso.css";
import "../../pacientes/pacientes.css";
import "../../prontuario/prontuario.css";
import "../rotina.css";
import "./precos.css";
export const dynamic = "force-dynamic";
export const metadata = {
  title: "Preços e repasses | AM Saúde Integrada",
  robots: { index: false, follow: false },
};
export default async function Pagina() {
  const inicial = await carregarPrecos(await exigirIdentidade());
  return (
    <div className="pagina-pacientes pagina-financeira">
      <main id="conteudo" tabIndex={-1}>
        <nav className="acoes-pagina" aria-label="Atalhos da página">
          <Link id="voltar-financeiro" href="/acesso">
            Minha conta
          </Link>
        </nav>
        <header className="cabecalho-financeiro">
          <p className="especialidades">Configuração financeira</p>
          <h1>Preços e repasses</h1>
          <p className="intro-pacientes">
            Defina os valores por serviço e profissional. Mudanças futuras preservam as regras
            anteriores e os preços já aplicados.
          </p>
        </header>
        <PainelPrecos inicial={inicial} />
      </main>
    </div>
  );
}
