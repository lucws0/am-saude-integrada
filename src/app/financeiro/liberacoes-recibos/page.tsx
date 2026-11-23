import { exigirIdentidade } from "@/shared/auth/pagina";
import { carregarPaginaLiberacoes } from "@/modules/financeiro/infrastructure/liberacoes-recibos/pagina";
import { PainelLiberacoes } from "./painel";
import "../../login/acesso.css";
import "../../pacientes/pacientes.css";
import "../precos/precos.css";
import "./painel.css";
export const dynamic = "force-dynamic";
export const metadata = {
  title: "Revisão técnica de recibos | AM Saúde Integrada",
  robots: { index: false, follow: false },
};
export default async function Pagina() {
  const inicial = await carregarPaginaLiberacoes(await exigirIdentidade());
  return (
    <main id="conteudo" className="pagina-pacientes liberacoes-recibos" tabIndex={-1}>
      <p>AM Saúde Integrada · Administração financeira</p>
      <h1>Revisão técnica de recibos</h1>
      <aside className="orientacao-precos">
        <strong>Emissão definitiva bloqueada · D-15 / D-16 pendentes</strong>
        <p>
          Aprovar o cadastro técnico ou registrar evidências não valida o parecer, não concede
          cobertura fiscal e não converte prévias em documentos definitivos.
        </p>
      </aside>
      <PainelLiberacoes usuarioId={inicial.usuarioId} />
    </main>
  );
}
