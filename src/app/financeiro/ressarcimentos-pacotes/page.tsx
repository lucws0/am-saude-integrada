import { exigirIdentidade } from "@/shared/auth/pagina";
import { prepararPaginaRessarcimentos } from "@/modules/financeiro/infrastructure/ressarcimentos-pacotes/pagina";
import { EncerramentoRegraA } from "./regra-a";
import { Conferencia } from "./conferencia";
import "../../login/acesso.css";
import "../../pacientes/pacientes.css";
import "../precos/precos.css";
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
    <main id="conteudo" className="ressarcimentos">
      <p className="especialidades">Financeiro · Administração</p>
      <h1>Conferir ressarcimento de pacote</h1>
      <p>Confira os valores e confirme o encerramento do pacote como administrador.</p>
      <EncerramentoRegraA usuarioId={ator.id} />
      <details>
        <summary>Propostas anteriores e análise de condições específicas</summary>
        <p>
          Este fluxo preserva propostas para análise. Sua aprovação não executa ressarcimento; use o
          encerramento acima para a Regra A.
        </p>
        <Conferencia usuarioId={ator.id} />
      </details>
    </main>
  );
}
