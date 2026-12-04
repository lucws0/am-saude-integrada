import Link from "next/link";
import { exigirIdentidade } from "@/shared/auth/pagina";
import { carregarCalendario } from "@/modules/agenda/infrastructure/pagina";
import { dataValida } from "@/modules/pacientes/domain/datas";
import { AgendaVisual } from "./agenda";
import "@/app/login/acesso.css";
import "../pacientes/pacientes.css";
import "./agenda.css";
export const dynamic = "force-dynamic";
export const metadata = {
  title: "Agenda | AM Saúde Integrada",
  robots: { index: false, follow: false },
};
export default async function Pagina({
  searchParams,
}: {
  searchParams: Promise<{ data?: string | string[] }>;
}) {
  const contexto = await carregarCalendario(await exigirIdentidade());
  const data = (await searchParams).data;
  const dataInicial =
    typeof data === "string" && data >= "1900-01-01" && data <= "2099-12-31" && dataValida(data)
      ? data
      : contexto.hoje;
  return (
    <div className="pagina-pacientes pagina-agenda">
      <main id="conteudo" tabIndex={-1}>
        <header className="topo-agenda">
          <div className="identidade-agenda">
            <h1>Agenda</h1>
            <p>Consulte os atendimentos por dia ou semana e acompanhe cada sessão.</p>
          </div>
          <div className="acoes-topo-agenda">
            <nav className="acoes-pagina" aria-label="Atalhos da página">
              <Link href="/agenda/apoio">Bloqueios e espera</Link>
              <Link href="/agenda/configuracao">Serviços e horários</Link>
            </nav>
            <Link className="ui-botao ui-botao--primario" href="/agenda/nova">
              Agendar sessão
            </Link>
          </div>
        </header>
        <AgendaVisual contexto={contexto} dataInicial={dataInicial} />
      </main>
    </div>
  );
}
