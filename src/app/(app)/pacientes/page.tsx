import { exigirIdentidade } from "@/shared/auth/pagina";
import { carregarPacientes } from "@/modules/pacientes/infrastructure/pagina";
import { Pacientes } from "./pacientes";
import "@/app/login/acesso.css";
import "./pacientes.css";
export const dynamic = "force-dynamic";
export const metadata = {
  title: "Pacientes | AM Saúde Integrada",
  robots: { index: false, follow: false },
};
export default async function PaginaPacientes() {
  const inicial = await carregarPacientes(await exigirIdentidade());
  return (
    <div className="pagina-pacientes">
      <main id="conteudo" tabIndex={-1}>
        <p className="especialidades">Recepção e atendimento</p>
        <h1>Pacientes</h1>
        <p className="intro-pacientes">
          Localize um cadastro e mantenha os dados de contato atualizados.
        </p>
        <Pacientes
          inicial={inicial.lista}
          podeEditar={inicial.podeEditar}
          podeAutorizarExcecao={inicial.podeAutorizarExcecao}
        />
      </main>
    </div>
  );
}
