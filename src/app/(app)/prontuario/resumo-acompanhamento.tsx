import type { AvaliacaoLida } from "@/modules/prontuario/application/avaliacoes";
export const nomesRegistros = {
  avaliacao: "Avaliação fisioterapêutica",
  evolucao: "Evolução por sessão",
  plano: "Plano de tratamento",
  exercicios: "Prescrição de exercícios",
  adendo: "Adendo clínico",
};
const civil = (d: string) =>
  d ? `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}` : "Pendente";
export function ResumoAcompanhamento({ conteudo }: { conteudo: AvaliacaoLida["conteudo"] }) {
  if ("texto" in conteudo) return <p className="texto-clinico">{conteudo.texto}</p>;
  if ("descricao" in conteudo)
    return (
      <dl className="resumo-avaliacao">
        {[
          ["Descrição da evolução", conteudo.descricao],
          ["Conduta realizada", conteudo.conduta],
          ["Resposta ao atendimento", conteudo.resposta],
          [
            "EVA",
            conteudo.eva === null
              ? "Pendente"
              : conteudo.eva.situacao === "informada"
                ? `${conteudo.eva.valor}/10`
                : `Não avaliada: ${conteudo.eva.justificativa}`,
          ],
        ].map(([k, v]) => (
          <div key={k}>
            <dt>{k}</dt>
            <dd>{v || "Pendente"}</dd>
          </div>
        ))}
      </dl>
    );
  if ("vigencia" in conteudo)
    return (
      <dl className="resumo-avaliacao">
        {[
          ["Objetivos", conteudo.objetivos],
          ["Orientação", conteudo.orientacao],
          ["Frequência", conteudo.frequencia],
          ["Vigência", `${civil(conteudo.vigencia.inicio)} a ${civil(conteudo.vigencia.fim)}`],
        ].map(([k, v]) => (
          <div key={k}>
            <dt>{k}</dt>
            <dd>{v || "Pendente"}</dd>
          </div>
        ))}
      </dl>
    );
  if ("exercicios" in conteudo)
    return (
      <ol className="exercicios-resumo">
        {conteudo.exercicios.map((e, i) => (
          <li key={i}>
            <h4>
              {i + 1}. {e.nome || "Exercício pendente"}
            </h4>
            <dl className="resumo-avaliacao">
              <div>
                <dt>Orientação</dt>
                <dd>{e.orientacao || "Pendente"}</dd>
              </div>
              <div>
                <dt>Frequência</dt>
                <dd>{e.frequencia || "Pendente"}</dd>
              </div>
              <div>
                <dt>Vigência</dt>
                <dd>
                  {civil(e.vigencia.inicio)} a {civil(e.vigencia.fim)}
                </dd>
              </div>
            </dl>
          </li>
        ))}
      </ol>
    );
  return null;
}
