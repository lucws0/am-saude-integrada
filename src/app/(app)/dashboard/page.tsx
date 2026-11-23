import Link from "next/link";
import { exigirIdentidade } from "@/shared/auth/pagina";
import { carregarContextoDashboard } from "@/modules/relatorios/infrastructure/pagina";
import { PainelDashboard } from "./dashboard";
import "@/app/login/acesso.css";
import "../pacientes/pacientes.css";
import "../financeiro/precos/precos.css";
import "./dashboard.css";
export const dynamic = "force-dynamic";
export const metadata = {
  title: "Indicadores | AM Saúde Integrada",
  robots: { index: false, follow: false },
};
export default async function PaginaDashboard() {
  const ator = await exigirIdentidade();
  const contexto = await carregarContextoDashboard(ator);
  return (
    <div className="pagina-pacientes pagina-dashboard">
      <header className="cabecalho">
        <span className="marca" aria-hidden="true">
          am
        </span>
        <p>AM Saúde Integrada</p>
        <nav aria-label="Navegação">
          <Link href="/acesso">Minha conta</Link>
        </nav>
      </header>
      <main id="conteudo" tabIndex={-1}>
        <p className="especialidades">Acompanhamento da clínica</p>
        <h1>Indicadores</h1>
        <p className="intro-pacientes">
          Consulte a agenda e os movimentos financeiros permitidos pelo seu perfil. Os dados são
          consultados no servidor; a atualização é manual.
        </p>
        <PainelDashboard key={contexto.usuarioId} inicial={contexto} />
      </main>
      <footer className="rodape">AM Saúde Integrada · Indicadores</footer>
    </div>
  );
}
