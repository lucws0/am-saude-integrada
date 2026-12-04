import { exigirIdentidade } from "@/shared/auth/pagina";
import { prepararPaginaRessarcimentos } from "@/modules/financeiro/infrastructure/ressarcimentos-pacotes/pagina";
import { EncerramentoRegraA } from "./regra-a";
import { Conferencia } from "./conferencia";
import "@/app/login/acesso.css";
import "../../pacientes/pacientes.css";
import "../precos/precos.css";
import "../rotina.css";
import "../operacoes.css";
import "./ressarcimentos.css";

export const dynamic = "force-dynamic";
export const metadata = {
  title: "Ressarcimento de pacote | AM Saúde Integrada",
  robots: { index: false, follow: false },
};

export default async function Pagina() {
  const ator = await exigirIdentidade();
  await prepararPaginaRessarcimentos(ator);
  return (
    <div className="pagina-pacientes pagina-financeira pagina-operacoes-financeiras pagina-ressarcimentos">
      <main id="conteudo" tabIndex={-1}>
        <header className="cabecalho-financeiro">
          <p className="especialidades">Financeiro · Administração</p>
          <h1>Conferir ressarcimento de pacote</h1>
          <p className="intro-pacientes">
            Confira os valores e confirme o encerramento do pacote como administrador.
          </p>
        </header>
        <div className="ressarcimentos">
          <EncerramentoRegraA usuarioId={ator.id} />
          <details>
            <summary>Propostas anteriores e análise de condições específicas</summary>
            <p>
              Este fluxo preserva propostas para análise. Sua aprovação não executa ressarcimento;
              use o encerramento acima para a Regra A.
            </p>
            <Conferencia usuarioId={ator.id} />
          </details>
        </div>
      </main>
    </div>
  );
}
