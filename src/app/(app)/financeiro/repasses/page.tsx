import Link from "next/link";
import { exigirIdentidade } from "@/shared/auth/pagina";
import { exigirAcessoRepasses } from "@/modules/financeiro/infrastructure/repasses-pagina";
import { PainelRepasses } from "./repasses";
import "@/app/login/acesso.css";
import "../../pacientes/pacientes.css";
import "../rotina.css";
import "./repasses.css";
export const dynamic = "force-dynamic";
export const metadata = {
  title: "Apuração de repasses | AM Saúde Integrada",
  robots: { index: false, follow: false },
};
export default async function Pagina() {
  const ator = await exigirIdentidade(),
    { fusoHorario } = await exigirAcessoRepasses(ator);
  return (
    <div className="pagina-pacientes pagina-financeira pagina-repasses">
      <main id="conteudo" tabIndex={-1}>
        <nav className="acoes-pagina" aria-label="Atalhos da página">
          <Link href="/financeiro/repasses/mensalidades">Repasses mensais</Link>
          <Link href="/financeiro/repasses/pacotes">Rateio de pacotes</Link>
          <Link href="/financeiro/repasses/liquidacoes">Liquidar repasses</Link>
        </nav>
        <header className="cabecalho-financeiro">
          <p className="especialidades">Financeiro · Comissão profissional</p>
          <h1>Apuração de repasses</h1>
          <p className="intro-pacientes">
            Confira o direito acumulado de cada cobrança e registre os ajustes com histórico. A
            liquidação dos valores é uma etapa separada.
          </p>
        </header>
        <PainelRepasses usuarioId={ator.id} fuso={fusoHorario} />
      </main>
    </div>
  );
}
