import Link from "next/link";
import { exigirIdentidade } from "@/shared/auth/pagina";
import { carregarApoioAgenda } from "@/modules/agenda/infrastructure/pagina";
import { ApoioAgenda } from "./painel";
import "@/app/login/acesso.css";
import "../../pacientes/pacientes.css";
import "../nova/nova.css";
import "./apoio.css";
export const dynamic = "force-dynamic";
export const metadata = {
  title: "Bloqueios e espera | AM Saúde Integrada",
  robots: { index: false, follow: false },
};
export default async function Pagina() {
  const inicial = await carregarApoioAgenda(await exigirIdentidade());
  return (
    <div className="pagina-pacientes">
      <main id="conteudo" tabIndex={-1}>
        <nav className="acoes-pagina" aria-label="Atalhos da página">
          <Link href="/agenda/nova">
            Agendar sessão
          </Link>
        </nav>
        <p className="especialidades">Organização dos atendimentos</p>
        <h1>Bloqueios e lista de espera</h1>
        <p className="intro-pacientes">
          Proteja horários indisponíveis e acompanhe pacientes que aguardam uma sessão.
        </p>
        <ApoioAgenda inicial={inicial} />
      </main>
    </div>
  );
}
