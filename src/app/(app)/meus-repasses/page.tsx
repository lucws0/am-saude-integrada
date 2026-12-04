import { exigirIdentidade } from "@/shared/auth/pagina";
import { exigirRepasseProprio } from "@/modules/financeiro/infrastructure/repasse-proprio-pagina";
import { MeusRepasses } from "./meus-repasses";
import "@/app/login/acesso.css";
import "../pacientes/pacientes.css";
import "../financeiro/rotina.css";
import "../financeiro/repasses/repasses.css";
import "./meus-repasses.css";
export const dynamic = "force-dynamic";
export const metadata = {
  title: "Meus repasses | AM Saúde Integrada",
  robots: { index: false, follow: false },
};
export default async function Pagina() {
  const ator = await exigirIdentidade(),
    { profissionalId, fusoHorario } = await exigirRepasseProprio(ator);
  return (
    <div className="pagina-pacientes pagina-financeira pagina-repasses">
      <main id="conteudo" tabIndex={-1}>
        <header className="cabecalho-financeiro">
          <p className="especialidades">Área do profissional · Consulta financeira</p>
          <h1>Meus repasses</h1>
          <p className="intro-pacientes">
            Acompanhe seu saldo apurado e os pagamentos registrados pela clínica.
          </p>
        </header>
        <MeusRepasses
          key={`${ator.id}:${profissionalId}`}
          usuarioId={ator.id}
          profissionalId={profissionalId}
          fuso={fusoHorario}
        />
      </main>
    </div>
  );
}
