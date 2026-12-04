import Link from "next/link";
import { notFound } from "next/navigation";
import { exigirIdentidade } from "@/shared/auth/pagina";
import { carregarPaginaProntuario } from "@/modules/prontuario/infrastructure/pagina";
import { AbasNavegacao } from "@/shared/ui/componentes";
import { PainelProntuario } from "./painel";
import "@/app/login/acesso.css";
import "../pacientes/pacientes.css";
import "./prontuario.css";
export const dynamic = "force-dynamic";
export const metadata = {
  title: "Prontuários | AM Saúde Integrada",
  robots: { index: false, follow: false },
  referrer: "no-referrer" as const,
};
export default async function PaginaProntuario({
  searchParams,
}: {
  searchParams: Promise<{ pacienteId?: string | string[] }>;
}) {
  const parametro = (await searchParams).pacienteId;
  if (Array.isArray(parametro)) notFound();
  const inicial = await carregarPaginaProntuario(await exigirIdentidade(), parametro);
  const contexto = inicial.pacienteContexto;
  const iniciais = contexto?.nome
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((parte) => parte[0])
    .join("")
    .toLocaleUpperCase("pt-BR");
  return (
    <div className="pagina-pacientes">
      <main id="conteudo" tabIndex={-1}>
        {contexto ? (
          <>
            <nav className="retorno-prontuario" aria-label="Retorno ao paciente">
              <Link href={`/pacientes/${contexto.id}?aba=prontuario`} prefetch={false}>
                Voltar ao paciente
              </Link>
            </nav>
            <header className="cabecalho-contexto-prontuario">
              <span className="iniciais-paciente" aria-hidden="true">
                {iniciais}
              </span>
              <div>
                <p className="especialidades">Atendimento clínico</p>
                <h1>Prontuário de {contexto.nome}</h1>
                <p>Consulta restrita ao seu vínculo e à sua especialidade.</p>
              </div>
            </header>
            <AbasNavegacao
              rotulo="Seções do paciente"
              itens={[
                { titulo: "Resumo", href: `/pacientes/${contexto.id}?aba=resumo` },
                { titulo: "Atendimentos", href: `/pacientes/${contexto.id}?aba=atendimentos` },
                { titulo: "Prontuário", href: `/prontuario?pacienteId=${contexto.id}` },
                { titulo: "Arquivos", href: `/pacientes/${contexto.id}?aba=arquivos` },
              ]}
              atual={`/prontuario?pacienteId=${contexto.id}`}
              className="abas-prontuario-contexto"
            />
          </>
        ) : (
          <>
            <p className="especialidades">Atendimento clínico</p>
            <h1>Prontuários</h1>
            <p className="intro-pacientes">
              Consulte a linha do tempo do paciente na sua área de atendimento.
            </p>
          </>
        )}
        <PainelProntuario key={contexto?.id ?? "geral"} {...inicial} />
      </main>
    </div>
  );
}
