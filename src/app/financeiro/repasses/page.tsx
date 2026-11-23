import Link from "next/link";
import { exigirIdentidade } from "@/shared/auth/pagina";
import { exigirAcessoRepasses } from "@/modules/financeiro/infrastructure/repasses-pagina";
import { PainelRepasses } from "./repasses";
import "../../login/acesso.css";
import "../../pacientes/pacientes.css";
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
    <div className="pagina-pacientes pagina-repasses">
      <header className="cabecalho">
        <span className="marca" aria-hidden="true">
          am
        </span>
        <p>AM Saúde Integrada</p>
        <nav aria-label="Navegação financeira">
          <Link href="/acesso">Minha conta</Link>
          <Link href="/financeiro/cobrancas">Cobranças</Link>
          <Link href="/financeiro/caixa">Caixa e despesas</Link>
          <Link href="/financeiro/repasses/mensalidades">Repasses mensais</Link>
          <Link href="/financeiro/repasses/pacotes">Rateio de pacotes</Link>
          <Link href="/financeiro/repasses/liquidacoes">Liquidar repasses</Link>
        </nav>
      </header>
      <main id="conteudo" tabIndex={-1}>
        <p className="especialidades">Financeiro · Comissão profissional</p>
        <h1>Apuração de repasses</h1>
        <p className="intro-pacientes">
          Confira o direito acumulado de cada cobrança e registre os ajustes com histórico. A
          liquidação dos valores é uma etapa separada.
        </p>
        <PainelRepasses usuarioId={ator.id} fuso={fusoHorario} />
      </main>
      <footer className="rodape">AM Saúde Integrada · Gestão financeira</footer>
    </div>
  );
}
