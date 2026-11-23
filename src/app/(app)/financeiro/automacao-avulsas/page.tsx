import { exigirIdentidade } from "@/shared/auth/pagina";
import { carregarAutomacaoAvulsas } from "@/modules/financeiro/infrastructure/automacao-avulsas/pagina";
import { Configurador } from "./configurador";
import "@/app/login/acesso.css";
import "../../pacientes/pacientes.css";
import "../precos/precos.css";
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
    <main className="pagina-acesso automacao-avulsas" id="conteudo" tabIndex={-1}>
      <p>Financeiro · Administração</p>
      <h1>Condições de cobrança avulsa</h1>
      <p>
        Configure um evento por vez. Ativação técnica não inicia o consumidor, não emite cobrança e
        não libera produção.
      </p>
      <Configurador inicial={dados} usuarioId={ator.id} />
    </main>
  );
}
