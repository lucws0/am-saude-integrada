import { exigirIdentidade } from "@/shared/auth/pagina";
import { exigirAcessoRepasses } from "@/modules/financeiro/infrastructure/repasses-pagina";
import { PainelLiquidacoes } from "./liquidacoes";
import "@/app/login/acesso.css";
import "../../../pacientes/pacientes.css";
import "../../rotina.css";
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
    <div className="pagina-pacientes pagina-financeira pagina-repasses">
      <main id="conteudo" tabIndex={-1}>
        <header className="cabecalho-financeiro">
          <p className="especialidades">Financeiro · Pagamento ao profissional</p>
          <h1>Liquidação de repasses</h1>
          <p className="intro-pacientes">
            Confira o saldo do profissional e registre o pagamento realizado ou a compensação
            acordada. Este registro não faz transferência bancária.
          </p>
        </header>
        <PainelLiquidacoes usuarioId={ator.id} fuso={fusoHorario} />
      </main>
    </div>
  );
}
