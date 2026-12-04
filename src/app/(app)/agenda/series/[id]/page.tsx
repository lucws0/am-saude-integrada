import Link from "next/link";
import { exigirIdentidade } from "@/shared/auth/pagina";
import { carregarEdicaoSerie } from "@/modules/agenda/infrastructure/pagina";
import { EditarSerie } from "./formulario";
import "@/app/login/acesso.css";
import "../../../pacientes/pacientes.css";
import "../../gestao.css";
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
  const formatarDia = (valor: string) =>
    new Intl.DateTimeFormat("pt-BR", { timeZone: "UTC", dateStyle: "short" }).format(
      new Date(`${valor}T12:00:00Z`),
    );
  const frequencia =
    inicial.regra.intervaloSemanas === 1
      ? "Toda semana"
      : `A cada ${inicial.regra.intervaloSemanas} semanas`;
  const agendaDoTrecho = `/agenda?data=${encodeURIComponent(corte.slice(0, 10))}`;
  return (
    <div className="pagina-pacientes pagina-agendamento pagina-agenda-gestao pagina-serie">
      <main id="conteudo" tabIndex={-1}>
        <header className="cabecalho-agenda-gestao">
          <div>
            <p className="especialidades">Agenda · Série semanal</p>
            <h1>Revisar série semanal</h1>
            <p className="intro-pacientes">
              {frequencia}, às {inicial.regra.horario}, de {formatarDia(inicial.regra.primeiraData)}
              {" até "}
              {formatarDia(inicial.regra.ate)} (limite de {inicial.regra.quantidade} sessões).
            </p>
            <p className="intro-pacientes">
              Esta edição altera o trecho escolhido e suas próximas sessões. Para alterar somente
              uma sessão, abra a data na Agenda.
            </p>
          </div>
          <nav className="acoes-pagina" aria-label="Atalhos da página">
            <Link href={agendaDoTrecho}>Voltar à agenda desta data</Link>
            <Link href="/agenda/nova">Agendar sessão</Link>
          </nav>
        </header>
        <EditarSerie
          key={inicial.id}
          inicial={inicial}
          salasIniciais={salas}
          corteInicial={corte}
          temAbertas={temAbertas}
        />
      </main>
    </div>
  );
}
