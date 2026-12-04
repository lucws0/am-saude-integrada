import { exigirIdentidade } from "@/shared/auth/pagina";
import { carregarPaginaRecibos } from "@/modules/financeiro/infrastructure/recibos-pagina";
import { PainelRecibos } from "./recibos";
import "@/app/login/acesso.css";
import "../../pacientes/pacientes.css";
import "../precos/precos.css";
import "../rotina.css";
import "./recibos.css";

export const dynamic = "force-dynamic";
export const metadata = {
  title: "Prévias de recibos | AM Saúde Integrada",
  robots: { index: false, follow: false },
};
export default async function Pagina() {
  const inicial = await carregarPaginaRecibos(await exigirIdentidade());
  return (
    <div className="pagina-pacientes pagina-financeira pagina-recibos">
      <main id="conteudo" tabIndex={-1}>
        <header className="cabecalho-financeiro">
          <p className="especialidades">Financeiro · Documentos internos</p>
          <h1>Prévias de recibos</h1>
          <p className="intro-pacientes">
            Consulte as fontes do recebimento e baixe a prévia documental quando disponível.
          </p>
        </header>
        <div className="orientacao-precos aviso-recibos">
          <strong>PRÉVIA INTERNA · D-16 pendente de validação</strong>
          <p>
            Modelo em conferência. Não autoriza emissão nem comprova cobertura fiscal. Emitente e
            pagador exigem declaração documental explícita.
          </p>
        </div>
        <PainelRecibos inicial={inicial} />
      </main>
    </div>
  );
}
