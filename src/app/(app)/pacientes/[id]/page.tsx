import Link from "next/link";
import { redirect } from "next/navigation";
import { exigirIdentidade } from "@/shared/auth/pagina";
import {
  carregarDetalhePaciente,
  carregarProximosAtendimentos,
} from "@/modules/pacientes/infrastructure/pagina";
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
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ aba?: string | string[] }>;
}) {
  const ator = await exigirIdentidade();
  const id = (await params).id;
  const { paciente, podeEditar, podeAutorizarExcecao, ...abas } = await carregarDetalhePaciente(
    ator,
    id,
  );
  const solicitada = (await searchParams).aba;
  const aba = typeof solicitada === "string" ? solicitada : "resumo";
  const permitidas = [
    "resumo",
    ...(abas.podeAtendimentos ? ["atendimentos"] : []),
    ...(abas.podeArquivos ? ["arquivos"] : []),
    ...(abas.podeProntuario ? ["prontuario"] : []),
    ...(abas.podeFinanceiro ? ["financeiro"] : []),
  ];
  if (!permitidas.includes(aba)) redirect(`/pacientes/${id}?aba=resumo`);
  const proximos =
    aba === "resumo" && abas.podeAtendimentos ? await carregarProximosAtendimentos(ator, id) : null;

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
          proximos={proximos}
          podeEditar={podeEditar}
          {...abas}
          aba={aba as "resumo" | "atendimentos" | "arquivos" | "prontuario" | "financeiro"}
          podeAutorizarExcecao={podeAutorizarExcecao}
        />
      </main>
    </div>
  );
}
