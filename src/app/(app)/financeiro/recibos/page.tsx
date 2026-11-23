import Link from "next/link";
import { exigirIdentidade } from "@/shared/auth/pagina";
import { carregarPaginaRecibos } from "@/modules/financeiro/infrastructure/recibos-pagina";
import { PainelRecibos } from "./recibos";
import "@/app/login/acesso.css";
import "../../pacientes/pacientes.css";
import "../precos/precos.css";
import "./recibos.css";

export const dynamic = "force-dynamic";
export const metadata = {
  title: "Prévias de recibos | AM Saúde Integrada",
  robots: { index: false, follow: false },
};
export default async function Pagina() {
  const inicial = await carregarPaginaRecibos(await exigirIdentidade());
  return (
    <div className="pagina-pacientes pagina-recibos">
      <header className="cabecalho">
        <span className="marca" aria-hidden="true">
          am
        </span>
        <p>AM Saúde Integrada</p>
        <nav aria-label="Navegação financeira">
          <Link href="/financeiro/recebimentos">Recebimentos</Link>
          <Link href="/acesso">Minha conta</Link>
        </nav>
      </header>
      <main id="conteudo" tabIndex={-1}>
        <p className="especialidades">Financeiro · Documentos internos</p>
        <h1>Prévias de recibos</h1>
        <div className="orientacao-precos aviso-recibos">
          <strong>PRÉVIA INTERNA · D-16 pendente de validação</strong>
          <p>
            Modelo em conferência. Não autoriza emissão nem comprova cobertura fiscal. Emitente e
            pagador exigem declaração documental explícita.
          </p>
        </div>
        <PainelRecibos inicial={inicial} />
      </main>
      <footer className="rodape">AM Saúde Integrada · PRÉVIA INTERNA</footer>
    </div>
  );
}
