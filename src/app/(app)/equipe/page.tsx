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
      <main id="conteudo" tabIndex={-1}>
        <header className="cabecalho-equipe">
          <p className="especialidades">Administração da clínica</p>
          <h1>Equipe e acessos</h1>
          <p className="resumo-equipe">
            Convide pessoas, ajuste perfis e acompanhe quem pode acessar a clínica.
          </p>
        </header>
        <Equipe inicial={inicial} meuId={ator.id} />
      </main>
    </div>
  );
}
