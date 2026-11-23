import Link from "next/link";
import { exigirIdentidade } from "@/shared/auth/pagina";
import { carregarCalendario } from "@/modules/agenda/infrastructure/pagina";
import { AgendaVisual } from "./agenda";
import "@/app/login/acesso.css";
import "../pacientes/pacientes.css";
import "./agenda.css";
export const dynamic = "force-dynamic";
export const metadata = {
  title: "Agenda | AM Saúde Integrada",
  robots: { index: false, follow: false },
};
export default async function Pagina() {
  const contexto = await carregarCalendario(await exigirIdentidade());
  return (
    <div className="pagina-pacientes pagina-agenda">
      <header className="cabecalho">
        <span className="marca" aria-hidden="true">
          am
        </span>
        <p>AM Saúde Integrada</p>
        <nav aria-label="Navegação da conta">
          <Link href="/acesso">Minha conta</Link>
          <Link href="/agenda/apoio">Bloqueios e espera</Link>
          <Link href="/agenda/configuracao">Serviços e horários</Link>
        </nav>
      </header>
      <main id="conteudo" tabIndex={-1}>
        <p className="especialidades">Cuidado multiprofissional</p>
        <div className="topo-agenda">
          <div>
            <h1>Agenda da clínica</h1>
            <p className="intro-pacientes">Organize o dia e acompanhe os atendimentos da equipe.</p>
          </div>
          <Link className="ui-botao ui-botao--primario" href="/agenda/nova">
            Agendar sessão
          </Link>
        </div>
        <AgendaVisual contexto={contexto} />
      </main>
      <footer className="rodape">AM Saúde Integrada · Agenda</footer>
    </div>
  );
}
