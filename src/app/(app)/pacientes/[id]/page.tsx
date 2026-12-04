import Link from "next/link";
import { exigirIdentidade } from "@/shared/auth/pagina";
import { carregarDetalhePaciente } from "@/modules/pacientes/infrastructure/pagina";
import { Pacientes } from "../pacientes";
import "@/app/login/acesso.css";
import "../pacientes.css";

export const dynamic = "force-dynamic";
export const metadata = {
  title: "Paciente | AM Saúde Integrada",
  robots: { index: false, follow: false },
  referrer: "no-referrer" as const,
};

export default async function PaginaDetalhePaciente({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const ator = await exigirIdentidade();
  const { paciente, podeEditar, podeAutorizarExcecao, podeAgendar } = await carregarDetalhePaciente(
    ator,
    (await params).id,
  );

  return (
    <div className="pagina-pacientes">
      <main id="conteudo" tabIndex={-1}>
        <nav className="acoes-pagina" aria-label="Navegação do paciente">
          <Link href="/pacientes" prefetch={false}>
            Voltar aos pacientes
          </Link>
        </nav>
        <Pacientes
          key={paciente.id}
          inicial={{ pacientes: [], proximo: null }}
          pacienteInicial={paciente}
          podeEditar={podeEditar}
          podeAgendar={podeAgendar}
          podeAutorizarExcecao={podeAutorizarExcecao}
        />
      </main>
    </div>
  );
}
