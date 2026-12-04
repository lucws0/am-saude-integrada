import { exigirIdentidade } from "@/shared/auth/pagina";
import { carregarAutomacaoAvulsas } from "@/modules/financeiro/infrastructure/automacao-avulsas/pagina";
import { Configurador } from "./configurador";
import "@/app/login/acesso.css";
import "../../pacientes/pacientes.css";
import "../precos/precos.css";
import "../rotina.css";
import "../operacoes.css";
import "./configurador.css";

export const dynamic = "force-dynamic";
export const metadata = {
  title: "Condições de cobrança avulsa | AM Saúde Integrada",
  robots: { index: false, follow: false },
};

export default async function Pagina() {
  const ator = await exigirIdentidade();
  const dados = await carregarAutomacaoAvulsas(ator);
  return (
    <div className="pagina-pacientes pagina-financeira pagina-operacoes-financeiras pagina-automacao-avulsas">
      <main id="conteudo" tabIndex={-1}>
        <header className="cabecalho-financeiro">
          <p className="especialidades">Financeiro · Administração</p>
          <h1>Condições de cobrança avulsa</h1>
          <p className="intro-pacientes">
            Configure um evento por vez. A ativação técnica não emite cobranças nem libera a
            execução automática.
          </p>
        </header>
        <div className="painel-automacao">
          <Configurador inicial={dados} usuarioId={ator.id} />
        </div>
      </main>
    </div>
  );
}
