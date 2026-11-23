import Link from "next/link";
import { exigirIdentidade } from "@/shared/auth/pagina";
import { carregarNovoAgendamento } from "@/modules/agenda/infrastructure/pagina";
import { NovoAgendamento } from "./formulario";
import "../../login/acesso.css";
import "../../pacientes/pacientes.css";
import "./nova.css";
export const dynamic = "force-dynamic";
export const metadata = {
  title: "Agendar sessão | AM Saúde Integrada",
  robots: { index: false, follow: false },
};
export default async function Pagina() {
  const ator = await exigirIdentidade();
  const { inicial, admin, profissionalId, fusoHorario } = await carregarNovoAgendamento(ator);
  return (
    <div className="pagina-pacientes">
      <header className="cabecalho">
        <span className="marca" aria-hidden="true">
          am
        </span>
        <p>AM Saúde Integrada</p>
        <nav aria-label="Navegação da conta">
          <Link href="/acesso">Minha conta</Link>
          <Link href="/agenda">Agenda</Link>
          <Link href="/agenda/configuracao">Serviços e horários</Link>
        </nav>
      </header>
      <main id="conteudo" tabIndex={-1}>
        <p className="especialidades">Agenda · Novo agendamento</p>
        <h1>Agendar sessão</h1>
        <p className="intro-pacientes">
          Agende uma sessão ou uma série semanal. Escolha o paciente, o profissional e o horário; a
          disponibilidade será conferida ao salvar.
        </p>
        <NovoAgendamento
          inicial={inicial}
          admin={admin}
          profissionalId={profissionalId}
          fusoClinica={fusoHorario}
        />
      </main>
      <footer className="rodape">AM Saúde Integrada · Agendamento</footer>
    </div>
  );
}
