import { exigirIdentidade } from "@/shared/auth/pagina";
import { carregarLegadoFaturamento } from "@/modules/financeiro/infrastructure/legado-faturamento-pagina";
import { PainelLegado } from "./legado";
import "@/app/login/acesso.css";
import "../../pacientes/pacientes.css";
import "../precos/precos.css";
import "../rotina.css";
import "../operacoes.css";
import "./legado.css";
export const dynamic = "force-dynamic";
export const metadata = {
  title: "Diagnóstico do legado | AM Saúde Integrada",
  robots: { index: false, follow: false },
};
export default async function Pagina() {
  const ator = await exigirIdentidade();
  const inicial = await carregarLegadoFaturamento(ator);
  return (
    <div className="pagina-pacientes pagina-financeira pagina-operacoes-financeiras pagina-legado">
      <main id="conteudo" tabIndex={-1}>
        <header className="cabecalho-financeiro">
          <p className="especialidades">Financeiro · Administração</p>
          <h1>Diagnóstico do legado financeiro</h1>
          <p className="intro-pacientes">
            Confira cobranças que ainda não têm origem identificada. Esta consulta preserva valores,
            pagamentos e histórico.
          </p>
        </header>
        <PainelLegado inicial={inicial} usuarioId={ator.id} />
      </main>
    </div>
  );
}
