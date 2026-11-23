import Link from "next/link";
import { notFound } from "next/navigation";
import { exigirIdentidade } from "@/shared/auth/pagina";
import { especialidadesPermitidas } from "@/modules/prontuario/infrastructure/pagina";
import { PainelClinico } from "./painel";
import "../../login/acesso.css";
import "../../pacientes/pacientes.css";
import "../solicitacoes/solicitacoes.css";
export const dynamic = "force-dynamic";
export const metadata = {
  title: "Privacidade clínica | AM Saúde Integrada",
  robots: { index: false, follow: false },
};
export default async function Pagina() {
  const ator = await exigirIdentidade();
  const especialidades = await especialidadesPermitidas(ator);
  if (!especialidades.length) notFound();
  return (
    <div className="pagina-pacientes">
      <header className="cabecalho">
        <p>AM Saúde Integrada</p>
        <Link href="/acesso">Minha conta</Link>
      </header>
      <main id="conteudo" tabIndex={-1}>
        <p className="especialidades">Profissional autor · Privacidade</p>
        <h1>Exportação clínica própria</h1>
        <p>
          Confira as fontes e registre sua decisão antes de preparar uma cópia. Notas privadas não
          fazem parte da exportação.
        </p>
        <PainelClinico
          usuarioId={ator.id}
          recursos={especialidades.map((e) =>
            e === "psicologia" ? "registroPsicologico" : "fisioterapia",
          )}
        />
      </main>
    </div>
  );
}
