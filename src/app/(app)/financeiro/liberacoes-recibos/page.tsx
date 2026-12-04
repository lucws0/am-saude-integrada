import { exigirIdentidade } from "@/shared/auth/pagina";
import { carregarPaginaLiberacoes } from "@/modules/financeiro/infrastructure/liberacoes-recibos/pagina";
import { PainelLiberacoes } from "./painel";
import "@/app/login/acesso.css";
import "../../pacientes/pacientes.css";
import "../precos/precos.css";
import "../rotina.css";
import "../operacoes.css";
import "./painel.css";

export const dynamic = "force-dynamic";
export const metadata = {
  title: "Revisão técnica de recibos | AM Saúde Integrada",
  robots: { index: false, follow: false },
};

export default async function Pagina() {
  const inicial = await carregarPaginaLiberacoes(await exigirIdentidade());
  return (
    <div className="pagina-pacientes pagina-financeira pagina-operacoes-financeiras pagina-liberacoes-recibos">
      <main id="conteudo" tabIndex={-1}>
        <header className="cabecalho-financeiro">
          <p className="especialidades">Financeiro · Administração</p>
          <h1>Revisão técnica de recibos</h1>
          <p className="intro-pacientes">
            Registre cadastro técnico, evidências e revisão. Aprovação não valida parecer, não
            concede cobertura fiscal e não converte prévias em documentos definitivos.
          </p>
        </header>
        <aside className="orientacao-precos">
          <strong>Emissão definitiva indisponível</strong>
          <p>
            Este fluxo preserva evidências administrativas. Ele não autoriza emissão definitiva de
            recibo.
          </p>
        </aside>
        <PainelLiberacoes usuarioId={inicial.usuarioId} />
      </main>
    </div>
  );
}
