import Link from "next/link";
import { exigirIdentidade } from "@/shared/auth/pagina";
import { carregarEdicaoSerie } from "@/modules/agenda/infrastructure/pagina";
import { EditarSerie } from "./formulario";
import "../../../login/acesso.css";
import "../../../pacientes/pacientes.css";
import "../../nova/nova.css";
import "./serie.css";
export const dynamic = "force-dynamic";
export const metadata = {
  title: "Série semanal | AM Saúde Integrada",
  robots: { index: false, follow: false },
};
export default async function Pagina({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ aPartirDe?: string | string[] }>;
}) {
  const { id } = await params;
  const { inicial, salas, corte, temAbertas } = await carregarEdicaoSerie(
    await exigirIdentidade(),
    id,
    (await searchParams).aPartirDe,
  );
  return (
    <div className="pagina-pacientes pagina-serie">
      <header className="cabecalho">
        <span className="marca" aria-hidden="true">
          am
        </span>
        <p>AM Saúde Integrada</p>
        <nav aria-label="Navegação da conta">
          <Link href="/acesso">Minha conta</Link>
          <Link href="/agenda">Agenda</Link>
          <Link href="/agenda/nova">Agendar sessão</Link>
        </nav>
      </header>
      <main id="conteudo" tabIndex={-1}>
        <p className="especialidades">Agenda · Série semanal</p>
        <h1>Revisar série semanal</h1>
        <p className="intro-pacientes">
          Revise esta e as próximas sessões. A prévia mostra quais horários mudam e quais registros
          serão preservados.
        </p>
        <EditarSerie
          key={inicial.id}
          inicial={inicial}
          salasIniciais={salas}
          corteInicial={corte}
          temAbertas={temAbertas}
        />
      </main>
      <footer className="rodape">AM Saúde Integrada · Agenda</footer>
    </div>
  );
}
