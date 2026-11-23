import Link from "next/link";
import { exigirIdentidade } from "@/shared/auth/pagina";
import { exigirPaginaPrivacidade } from "@/modules/privacidade/infrastructure/pagina";
import { PainelSolicitacoes } from "./painel";
import "@/app/login/acesso.css";
import "../../pacientes/pacientes.css";
import "./solicitacoes.css";
export const dynamic = "force-dynamic";
export const metadata = {
  title: "Solicitações de privacidade | AM Saúde Integrada",
  robots: { index: false, follow: false },
};
export default async function Pagina() {
  const ator = await exigirIdentidade();
  await exigirPaginaPrivacidade(ator);
  return (
    <div className="pagina-pacientes">
      <header className="cabecalho">
        <span className="marca" aria-hidden="true">
          am
        </span>
        <p>AM Saúde Integrada</p>
        <nav aria-label="Navegação administrativa">
          <Link href="/acesso">Minha conta</Link>
          <Link href="/pacientes">Pacientes</Link>
        </nav>
      </header>
      <main id="conteudo" tabIndex={-1}>
        <p className="especialidades">Administração · Privacidade</p>
        <h1>Solicitações do titular</h1>
        <p className="intro-pacientes">
          Verifique a identidade, registre as análises por categoria e prepare cópias
          administrativas para entrega mediada. Esta área não abre conteúdo clínico ou notas
          privadas.
        </p>
        <PainelSolicitacoes usuarioId={ator.id} />
      </main>
    </div>
  );
}
