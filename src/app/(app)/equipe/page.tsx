import Link from "next/link";
import { exigirIdentidade } from "@/shared/auth/pagina";
import { carregarEquipe } from "@/modules/identidade/infrastructure/pagina";
import { Equipe } from "./equipe";
import "@/app/login/acesso.css";
import "./equipe.css";
export const metadata = { title: "Equipe e acessos | AM Saúde Integrada" };
export const dynamic = "force-dynamic";
export default async function PaginaEquipe() {
  const ator = await exigirIdentidade();
  const inicial = await carregarEquipe(ator);
  return (
    <div className="pagina-equipe">
      <header className="cabecalho">
        <span className="marca" aria-hidden="true">
          am
        </span>
        <p>AM Saúde Integrada</p>
        <nav aria-label="Conta e administração">
          <Link href="/acesso">Minha conta</Link>
        </nav>
      </header>
      <main id="conteudo" tabIndex={-1}>
        <p className="especialidades">Administração da clínica</p>
        <h1>Equipe e acessos</h1>
        <p className="resumo-equipe">
          Convide pessoas, ajuste perfis e acompanhe quem pode acessar a clínica.
        </p>
        <Equipe inicial={inicial} meuId={ator.id} />
      </main>
      <footer className="rodape">AM Saúde Integrada · Gestão da equipe</footer>
    </div>
  );
}
