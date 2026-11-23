import Link from "next/link";
import { exigirIdentidade } from "@/shared/auth/pagina";
import { carregarConfiguracao } from "@/modules/agenda/infrastructure/pagina";
import { Configuracao } from "./configuracao";
import "../../login/acesso.css";
import "../../pacientes/pacientes.css";
import "./configuracao.css";
export const dynamic = "force-dynamic";
export const metadata = {
  title: "Configuração da agenda | AM Saúde Integrada",
  robots: { index: false, follow: false },
};
export default async function Pagina() {
  const inicial = await carregarConfiguracao(await exigirIdentidade());
  return (
    <div className="pagina-pacientes">
      <header className="cabecalho">
        <span className="marca" aria-hidden="true">
          am
        </span>
        <p>AM Saúde Integrada</p>
        <nav aria-label="Navegação da conta">
          <Link href="/acesso">Minha conta</Link>
        </nav>
      </header>
      <main id="conteudo" tabIndex={-1}>
        <p className="especialidades">Preparação da agenda</p>
        <h1>Serviços e horários</h1>
        <p className="intro-pacientes">
          Organize serviços, salas e a disponibilidade da equipe antes de agendar.
        </p>
        <Configuracao inicial={inicial} />
      </main>
      <footer className="rodape">AM Saúde Integrada · Configuração da agenda</footer>
    </div>
  );
}
