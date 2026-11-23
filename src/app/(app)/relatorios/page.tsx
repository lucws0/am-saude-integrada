import Link from "next/link";
import { exigirIdentidade } from "@/shared/auth/pagina";
import { carregarContextoRelatorios } from "@/modules/relatorios/infrastructure/pagina";
import { PainelRelatorios } from "./relatorios";
import "@/app/login/acesso.css";
import "../pacientes/pacientes.css";
import "../financeiro/precos/precos.css";
import "../dashboard/dashboard.css";
export const dynamic = "force-dynamic";
export const metadata = {
  title: "Relatórios | AM Saúde Integrada",
  robots: { index: false, follow: false },
};
export default async function PaginaRelatorios() {
  const inicial = await carregarContextoRelatorios(await exigirIdentidade());
  return (
    <div className="pagina-pacientes pagina-dashboard">
      <header className="cabecalho">
        <span className="marca" aria-hidden="true">
          am
        </span>
        <p>AM Saúde Integrada</p>
        <nav aria-label="Navegação">
          <Link href="/acesso">Minha conta</Link>
        </nav>
      </header>
      <main id="conteudo" tabIndex={-1}>
        <p className="especialidades">Exportação administrativa</p>
        <h1>Relatórios</h1>
        <p className="intro-pacientes">
          Baixe indicadores agregados em CSV ou PDF, conforme as permissões da sua conta. A geração
          é registrada em auditoria e não inclui prontuários, notas privadas ou identificação de
          pacientes.
        </p>
        {process.env.RELATORIOS_FILA_HABILITADA === "true" && (
          <p>
            <Link href="/relatorios/fila">Preparar e acompanhar relatórios em segundo plano</Link>
          </p>
        )}
        <PainelRelatorios key={inicial.usuarioId} inicial={inicial} />
      </main>
      <footer className="rodape">AM Saúde Integrada · Relatórios</footer>
    </div>
  );
}
