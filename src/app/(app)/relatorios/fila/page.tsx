import Link from "next/link";
import { notFound } from "next/navigation";
import { exigirIdentidade } from "@/shared/auth/pagina";
import { carregarContextoRelatorios } from "@/modules/relatorios/infrastructure/pagina";
import { PainelFila } from "./painel";
import "@/app/login/acesso.css";
import "../../pacientes/pacientes.css";
import "../../financeiro/precos/precos.css";
import "../../dashboard/dashboard.css";
import "./fila.css";
export const dynamic = "force-dynamic";
export const metadata = {
  title: "Relatórios em segundo plano | AM Saúde Integrada",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};
export default async function PaginaFila() {
  const ator = await exigirIdentidade();
  if (process.env.RELATORIOS_FILA_HABILITADA !== "true") notFound();
  const inicial = await carregarContextoRelatorios(ator);
  return (
    <div className="pagina-pacientes pagina-dashboard pagina-fila-relatorios">
      <main id="conteudo" tabIndex={-1}>
        <header className="topo-dashboard cabecalho-fila-relatorios">
          <div>
            <p className="especialidades">Exportação administrativa</p>
            <h1>Relatórios em segundo plano</h1>
            <p className="intro-pacientes">
              Solicite uma cópia e acompanhe o preparo. Os dados refletem o momento da geração. O
              download fica disponível apenas para sua conta, até a expiração indicada.
            </p>
          </div>
          <nav className="acoes-pagina" aria-label="Atalhos da página">
            <Link href="/relatorios">Voltar aos relatórios</Link>
          </nav>
        </header>
        <PainelFila inicial={inicial} />
      </main>
    </div>
  );
}
