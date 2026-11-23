import Link from "next/link";
import { exigirIdentidade } from "@/shared/auth/pagina";
import { exigirRepasseProprio } from "@/modules/financeiro/infrastructure/repasse-proprio-pagina";
import { MeusRepasses } from "./meus-repasses";
import "@/app/login/acesso.css";
import "../pacientes/pacientes.css";
import "../financeiro/repasses/repasses.css";
import "./meus-repasses.css";
export const dynamic = "force-dynamic";
export const metadata = {
  title: "Meus repasses | AM Saúde Integrada",
  robots: { index: false, follow: false },
};
export default async function Pagina() {
  const ator = await exigirIdentidade(),
    { profissionalId, fusoHorario } = await exigirRepasseProprio(ator);
  return (
    <div className="pagina-pacientes pagina-repasses">
      <header className="cabecalho">
        <span className="marca" aria-hidden="true">
          am
        </span>
        <p>AM Saúde Integrada</p>
        <nav aria-label="Navegação profissional">
          <Link href="/acesso">Minha conta</Link>
          <Link href="/agenda">Agenda</Link>
          <Link href="/prontuario">Prontuários</Link>
        </nav>
      </header>
      <main id="conteudo" tabIndex={-1}>
        <p className="especialidades">Área do profissional · Consulta financeira</p>
        <h1>Meus repasses</h1>
        <p className="intro-pacientes">
          Acompanhe seu saldo apurado e os pagamentos registrados pela clínica.
        </p>
        <MeusRepasses
          key={`${ator.id}:${profissionalId}`}
          usuarioId={ator.id}
          profissionalId={profissionalId}
          fuso={fusoHorario}
        />
      </main>
      <footer className="rodape">AM Saúde Integrada · Área do profissional</footer>
    </div>
  );
}
