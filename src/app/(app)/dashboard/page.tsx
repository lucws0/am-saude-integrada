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
      <main id="conteudo" tabIndex={-1}>
        <header className="topo-dashboard">
          <p className="especialidades">Acompanhamento</p>
          <h1>Indicadores</h1>
          <p>Agenda e movimentos financeiros permitidos pelo seu perfil. Atualização manual.</p>
        </header>
        <PainelDashboard key={contexto.usuarioId} inicial={contexto} />
      </main>
    </div>
  );
}
