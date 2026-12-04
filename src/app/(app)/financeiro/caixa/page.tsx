import { exigirIdentidade } from "@/shared/auth/pagina";
import { carregarDiaCaixa } from "@/modules/financeiro/infrastructure/caixa-pagina";
import { PainelCaixa } from "./caixa";
import "@/app/login/acesso.css";
import "../../pacientes/pacientes.css";
import "../rotina.css";
import "./caixa.css";
export const dynamic = "force-dynamic";
export const metadata = {
  title: "Caixa e despesas | AM Saúde Integrada",
  robots: { index: false, follow: false },
};
export default async function Pagina() {
  const ator = await exigirIdentidade();
  const dia = await carregarDiaCaixa(ator);
  return (
    <div className="pagina-pacientes pagina-financeira pagina-caixa">
      <main id="conteudo" tabIndex={-1}>
        <header className="cabecalho-financeiro">
          <p className="especialidades">Financeiro · Rotina da clínica</p>
          <h1>Caixa e despesas</h1>
          <p className="intro-pacientes">
            Confira o dinheiro do dia, acompanhe contas a pagar e preserve o histórico de cada
            fechamento.
          </p>
        </header>
        <PainelCaixa usuarioId={ator.id} dataInicial={dia.data} fuso={dia.fusoHorario} />
      </main>
    </div>
  );
}
