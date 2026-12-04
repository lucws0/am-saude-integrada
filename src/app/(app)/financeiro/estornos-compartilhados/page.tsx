import { exigirIdentidade } from "@/shared/auth/pagina";
import { prepararPaginaEstornosCompartilhados } from "@/modules/financeiro/infrastructure/estornos-compartilhados/pagina";
import { ConferenciaEstornos } from "./conferencia";
import "@/app/login/acesso.css";
import "../../pacientes/pacientes.css";
import "../precos/precos.css";
import "../rotina.css";
import "../operacoes.css";
import "../ressarcimentos-pacotes/ressarcimentos.css";

export const dynamic = "force-dynamic";
export const metadata = {
  title: "Reversão por alocação | AM Saúde Integrada",
  robots: { index: false, follow: false },
};

export default async function Pagina() {
  const ator = await exigirIdentidade();
  const acesso = await prepararPaginaEstornosCompartilhados(ator);
  return (
    <div className="pagina-pacientes pagina-financeira pagina-operacoes-financeiras pagina-ressarcimentos">
      <main id="conteudo" tabIndex={-1}>
        <header className="cabecalho-financeiro">
          <p className="especialidades">Financeiro · Recebimentos</p>
          <h1>Reverter parcelas de um pagamento</h1>
          <p className="intro-pacientes">
            Selecione somente as cobranças e os valores que precisam de reversão. As demais parcelas
            serão preservadas.
          </p>
        </header>
        <div className="ressarcimentos">
          <aside>
            <strong>Reversão contábil explícita</strong>
            <p>
              Aprovar prepara o plano. Aplicar reabre o saldo correspondente, mas não comprova
              transferência ou devolução. Pacote usado exige autorização comercial verificável.
            </p>
          </aside>
          <ConferenciaEstornos usuarioId={ator.id} podeAprovar={acesso.podeAprovar} />
        </div>
      </main>
    </div>
  );
}
