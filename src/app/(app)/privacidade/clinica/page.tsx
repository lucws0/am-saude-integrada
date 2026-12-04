import { notFound } from "next/navigation";
import { exigirIdentidade } from "@/shared/auth/pagina";
import { especialidadesPermitidas } from "@/modules/prontuario/infrastructure/pagina";
import { PainelClinico } from "./painel";
import "@/app/login/acesso.css";
import "../../pacientes/pacientes.css";
import "../solicitacoes/solicitacoes.css";
import "./clinica.css";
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
    <div className="pagina-pacientes pagina-clinica-propria">
      <main id="conteudo" tabIndex={-1}>
        <header className="cabecalho-clinico-proprio">
          <p className="especialidades">Profissional autor · Privacidade</p>
          <h1>Exportação clínica própria</h1>
          <p className="intro-pacientes">
            Confira seus registros, aprove sua parcela e prepare uma cópia para entrega mediada ao
            titular. Notas privadas não fazem parte da exportação.
          </p>
        </header>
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
