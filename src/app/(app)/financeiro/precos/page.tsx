import Link from "next/link";
import { exigirIdentidade } from "@/shared/auth/pagina";
import { carregarPrecos } from "@/modules/financeiro/infrastructure/pagina";
import { PainelPrecos } from "./precos";
import "@/app/login/acesso.css";
import "../../pacientes/pacientes.css";
import "../../prontuario/prontuario.css";
import "./precos.css";
export const dynamic = "force-dynamic";
export const metadata = {
  title: "Preços e repasses | AM Saúde Integrada",
  robots: { index: false, follow: false },
};
export default async function Pagina() {
  const inicial = await carregarPrecos(await exigirIdentidade());
  return (
    <div className="pagina-pacientes">
      <header className="cabecalho">
        <span className="marca" aria-hidden="true">
          am
        </span>
        <p>AM Saúde Integrada</p>
        <nav aria-label="Navegação da conta">
          <Link id="voltar-financeiro" href="/acesso">
            Minha conta
          </Link>
        </nav>
      </header>
      <main id="conteudo" tabIndex={-1}>
        <p className="especialidades">Configuração financeira</p>
        <h1>Preços e repasses</h1>
        <p className="intro-pacientes">
          Defina os valores por serviço e profissional. Mudanças futuras preservam as regras
          anteriores e os preços já aplicados.
        </p>
        <PainelPrecos inicial={inicial} />
      </main>
      <footer className="rodape">AM Saúde Integrada · Configuração financeira</footer>
    </div>
  );
}
