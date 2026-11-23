import { exigirIdentidade } from "@/shared/auth/pagina";
import { carregarPaginaProntuario } from "@/modules/prontuario/infrastructure/pagina";
import { PainelProntuario } from "./painel";
import "@/app/login/acesso.css";
import "../pacientes/pacientes.css";
import "./prontuario.css";
export const dynamic = "force-dynamic";
export const metadata = {
  title: "Prontuários | AM Saúde Integrada",
  robots: { index: false, follow: false },
};
export default async function PaginaProntuario() {
  const inicial = await carregarPaginaProntuario(await exigirIdentidade());
  return (
    <div className="pagina-pacientes">
      <main id="conteudo" tabIndex={-1}>
        <p className="especialidades">Atendimento clínico</p>
        <h1>Prontuários</h1>
        <p className="intro-pacientes">
          Consulte a linha do tempo do paciente na sua área de atendimento.
        </p>
        <PainelProntuario {...inicial} />
      </main>
    </div>
  );
}
