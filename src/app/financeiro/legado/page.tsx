import Link from "next/link";
import { exigirIdentidade } from "@/shared/auth/pagina";
import { carregarLegadoFaturamento } from "@/modules/financeiro/infrastructure/legado-faturamento-pagina";
import { PainelLegado } from "./legado";
import "../../login/acesso.css";
import "../../pacientes/pacientes.css";
import "../precos/precos.css";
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
    <div className="pagina-pacientes pagina-legado">
      <header className="cabecalho">
        <span className="marca" aria-hidden="true">
          am
        </span>
        <p>AM Saúde Integrada</p>
        <nav aria-label="Navegação financeira">
          <Link href="/acesso">Minha conta</Link>
          <Link href="/financeiro/cobrancas">Cobranças</Link>
          <Link href="/financeiro/recebimentos">Recebimentos</Link>
        </nav>
      </header>
      <main id="conteudo" tabIndex={-1}>
        <p className="especialidades">Financeiro · Administração</p>
        <h1>Diagnóstico do legado financeiro</h1>
        <p className="intro-pacientes">
          Confira cobranças que ainda não têm origem identificada. Esta consulta preserva valores,
          pagamentos e histórico.
        </p>
        <PainelLegado inicial={inicial} usuarioId={ator.id} />
      </main>
      <footer className="rodape">AM Saúde Integrada · Diagnóstico financeiro</footer>
    </div>
  );
}
