import Link from "next/link";
import { exigirIdentidade } from "@/shared/auth/pagina";
import { exigirAcessoRepasses } from "@/modules/financeiro/infrastructure/repasses-pagina";
import { podeAdministrarRepassesMensais } from "@/modules/financeiro/infrastructure/mensalidades-repasses-http";
import { PainelMensal } from "./painel";
import "../../../login/acesso.css";
import "../../../pacientes/pacientes.css";
import "../repasses.css";
import "./mensalidades.css";
export const dynamic = "force-dynamic";
export const metadata = {
  title: "Repasses de mensalidades | AM Saúde Integrada",
  robots: { index: false, follow: false },
};
export default async function Pagina() {
  const ator = await exigirIdentidade();
  const { fusoHorario } = await exigirAcessoRepasses(ator);
  const admin = await podeAdministrarRepassesMensais(ator);
  return (
    <div className="pagina-pacientes pagina-repasses">
      <header className="cabecalho">
        <span className="marca" aria-hidden="true">
          am
        </span>
        <p>AM Saúde Integrada</p>
        <nav aria-label="Navegação financeira">
          <Link href="/financeiro/repasses">Repasses</Link>
          <Link href="/financeiro/mensalidades">Contratos mensais</Link>
          <Link href="/financeiro/repasses/liquidacoes">Liquidar repasses</Link>
        </nav>
      </header>
      <main id="conteudo" tabIndex={-1}>
        <p className="especialidades">Financeiro · Comissão mensal</p>
        <h1>Repasses de mensalidades</h1>
        <p className="intro-pacientes">
          Confira a cobrança da competência, declare as condições e distribua o orçamento por
          unidade. A apuração registra direitos; o pagamento é feito na liquidação.
        </p>
        <PainelMensal usuarioId={ator.id} admin={admin} fuso={fusoHorario} />
      </main>
      <footer className="rodape">AM Saúde Integrada · Gestão financeira</footer>
    </div>
  );
}
