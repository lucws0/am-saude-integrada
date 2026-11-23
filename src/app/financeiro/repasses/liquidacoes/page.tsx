import Link from "next/link";
import { exigirIdentidade } from "@/shared/auth/pagina";
import { exigirAcessoRepasses } from "@/modules/financeiro/infrastructure/repasses-pagina";
import { PainelLiquidacoes } from "./liquidacoes";
import "../../../login/acesso.css";
import "../../../pacientes/pacientes.css";
import "../repasses.css";
import "./liquidacoes.css";
export const dynamic = "force-dynamic";
export const metadata = {
  title: "Liquidação de repasses | AM Saúde Integrada",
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
          <Link href="/financeiro/repasses">Apuração de repasses</Link>
          <Link href="/financeiro/caixa">Caixa e despesas</Link>
        </nav>
      </header>
      <main id="conteudo" tabIndex={-1}>
        <p className="especialidades">Financeiro · Pagamento ao profissional</p>
        <h1>Liquidação de repasses</h1>
        <p className="intro-pacientes">
          Confira o saldo do profissional e registre o pagamento realizado ou a compensação
          acordada. Este registro não faz transferência bancária.
        </p>
        <PainelLiquidacoes usuarioId={ator.id} fuso={fusoHorario} />
      </main>
      <footer className="rodape">AM Saúde Integrada · Gestão financeira</footer>
    </div>
  );
}
