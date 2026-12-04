import Link from "next/link";
import type { PacienteDetalhe } from "@/modules/pacientes/application/pacientes";
import type { ProximosAtendimentos } from "@/modules/pacientes/application/proximos-atendimentos";
import { Selo } from "@/shared/ui/componentes";

const dataBr = (valor: string) => valor.split("-").reverse().join("/");
const cpfBr = (valor: string | null) =>
  valor ? valor.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, "$1.$2.$3-$4") : "Não informado";
function telefoneBr(valor: string | null) {
  if (!valor) return "Não informado";
  const nacional = valor.startsWith("+55") ? valor.slice(3) : valor;
  const prefixo = valor.startsWith("+55") ? "+55 " : "";
  return /^\d{10,11}$/.test(nacional)
    ? prefixo + nacional.replace(/(\d{2})(\d{4,5})(\d{4})/, "($1) $2-$3")
    : valor;
}
function dataHora(valor: string, fusoHorario: string) {
  return new Intl.DateTimeFormat("pt-BR", {
    timeZone: fusoHorario,
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(valor));
}

export function ResumoPaciente({
  paciente,
  proximos,
  podeAgendar,
}: {
  paciente: PacienteDetalhe;
  proximos: ProximosAtendimentos | null;
  podeAgendar: boolean;
}) {
  return (
    <div className="grade-resumo-paciente">
      <section className="cartao-resumo-paciente" aria-labelledby="dados-resumo-titulo">
        <h2 id="dados-resumo-titulo">Dados pessoais e contato</h2>
        <p className="origem-resumo-paciente">Fonte: cadastro autorizado do paciente.</p>
        <dl className="dados-paciente">
          <dt>Nome completo</dt>
          <dd>{paciente.nome}</dd>
          <dt>Nome social</dt>
          <dd>{paciente.nomeSocial || "Não informado"}</dd>
          <dt>Nascimento</dt>
          <dd>{dataBr(paciente.nascimento)}</dd>
          <dt>CPF</dt>
          <dd>{cpfBr(paciente.documento)}</dd>
          <dt>Telefone</dt>
          <dd>{telefoneBr(paciente.telefone)}</dd>
          <dt>E-mail</dt>
          <dd>
            {paciente.email ? (
              <>
                {paciente.email.split("@")[0]}
                <wbr />@{paciente.email.split("@")[1]}
              </>
            ) : (
              "Não informado"
            )}
          </dd>
          <dt>Endereço</dt>
          <dd>
            {[
              paciente.logradouro,
              paciente.numero,
              paciente.complemento,
              paciente.bairro,
              paciente.cidade,
              paciente.uf,
              paciente.cep,
            ]
              .filter(Boolean)
              .join(" · ") || "Não informado"}
          </dd>
        </dl>
      </section>
      {proximos && (
        <section className="cartao-resumo-paciente" aria-labelledby="proximos-resumo-titulo">
          <h2 id="proximos-resumo-titulo">Próximos atendimentos</h2>
          <p className="origem-resumo-paciente">
            Fonte: agenda autorizada · Horário da clínica: {proximos.fusoHorario}.
          </p>
          {proximos.itens.length ? (
            <ol className="lista-proximos-paciente">
              {proximos.itens.map((sessao) => (
                <li key={sessao.id}>
                  <div className="topo-proximo-paciente">
                    <time dateTime={sessao.inicio}>
                      {dataHora(sessao.inicio, proximos.fusoHorario)}
                    </time>
                    <Selo tom={sessao.status === "confirmado" ? "sucesso" : "aviso"}>
                      {sessao.status === "confirmado" ? "Confirmado" : "Agendado"}
                    </Selo>
                  </div>
                  <strong>{sessao.servicoNome}</strong>
                  <span>Profissional: {sessao.profissionalNome}</span>
                  <span>
                    Modalidade:{" "}
                    {sessao.modalidade === "online"
                      ? "Online"
                      : sessao.modalidade === "presencial"
                        ? "Presencial"
                        : "Não informada"}
                  </span>
                </li>
              ))}
            </ol>
          ) : (
            <div className="vazio-proximos-paciente">
              <p>Nenhum atendimento futuro visível para este acesso.</p>
              {podeAgendar && paciente.situacao === "ativo" ? (
                <p>Use “Agendar sessão” no cabeçalho para marcar um horário.</p>
              ) : (
                <Link href="/agenda" prefetch={false}>
                  Consultar agenda
                </Link>
              )}
            </div>
          )}
        </section>
      )}
    </div>
  );
}
