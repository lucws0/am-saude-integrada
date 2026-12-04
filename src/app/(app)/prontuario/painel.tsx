"use client";
import { useRef, useState, useSyncExternalStore, type FormEvent } from "react";
import { mutacaoJson } from "@/shared/http/cliente";
import type {
  ListaProntuarios,
  TimelineProntuario,
} from "@/modules/prontuario/application/prontuarios";
import { PsicologiaPainel } from "./psicologia";
import { AcompanhamentoFisio } from "./acompanhamento";
import { AvaliacoesFisioterapia } from "./avaliacoes";
type Especialidade = "psicologia" | "fisioterapia";
type Pessoa = { id: string; nome: string };
const nomes = { psicologia: "Psicologia", fisioterapia: "Fisioterapia" };
const eventos: Record<string, string> = {
  abertura: "Prontuário aberto",
  avaliacao: "Avaliação registrada",
  finalizacao: "Registro finalizado",
  evolucao: "Evolução registrada",
  plano: "Plano de tratamento",
  exercicios: "Exercícios prescritos",
  registro_psicologico: "Registro psicológico",
  finalizacao_psicologica: "Registro psicológico finalizado",
  adendo: "Adendo registrado",
};
const assinar = () => () => {};
async function consultar<T>(params: Record<string, string>): Promise<T> {
  const resposta = await fetch(`/api/prontuario?${new URLSearchParams(params)}`, {
    cache: "no-store",
  });
  const d = await resposta.json();
  if (!resposta.ok) throw new Error(d.erro ?? "Consulta indisponível. Tente novamente.");
  return d;
}
export function PainelProntuario(inicial: {
  usuarioId: string;
  especialidades: Especialidade[];
  pacientes: Pessoa[];
  proximo: string | null;
  fuso: string;
  pacienteContexto: Pessoa | null;
  listaInicial: ListaProntuarios | null;
}) {
  const pronto = useSyncExternalStore(
    assinar,
    () => true,
    () => false,
  );
  const [pacientes, setPacientes] = useState(inicial.pacientes),
    [proximoPaciente, setProximoPaciente] = useState(inicial.proximo);
  const [pacienteId, setPacienteId] = useState(inicial.pacienteContexto?.id ?? ""),
    [especialidade, setEspecialidade] = useState<Especialidade>(inicial.especialidades[0]);
  const [bloqueioAval, setBloqueioAval] = useState(false),
    [bloqueioAcomp, setBloqueioAcomp] = useState(false);
  const [bloqueioPsi, setBloqueioPsi] = useState(false);
  const bloqueado = bloqueioAval || bloqueioAcomp || bloqueioPsi;
  const [lista, setLista] = useState<ListaProntuarios | null>(inicial.listaInicial),
    [timeline, setTimeline] = useState<TimelineProntuario | null>(null);
  const [ocupado, setOcupado] = useState(false),
    [erro, setErro] = useState(""),
    [aviso, setAviso] = useState("");
  const erroRef = useRef<HTMLParagraphElement>(null),
    avisoRef = useRef<HTMLParagraphElement>(null);
  const linhaRef = useRef<HTMLHeadingElement>(null);
  const data = (s: string) =>
    new Intl.DateTimeFormat("pt-BR", {
      timeZone: inicial.fuso,
      dateStyle: "short",
      timeStyle: "short",
    }).format(new Date(s));
  function limpar() {
    setLista(null);
    setTimeline(null);
    setErro("");
    setAviso("");
  }
  async function executar(acao: () => Promise<void>) {
    setOcupado(true);
    setErro("");
    setAviso("");
    try {
      await acao();
    } catch (e) {
      setLista(null);
      setTimeline(null);
      setErro(e instanceof Error ? e.message : "Operação indisponível.");
      requestAnimationFrame(() => erroRef.current?.focus());
    } finally {
      setOcupado(false);
    }
  }
  async function listar(depois?: string) {
    const d = await consultar<ListaProntuarios>({
      tipo: "prontuarios",
      pacienteId,
      especialidade,
      ...(depois ? { depois } : {}),
    });
    setLista((atual) => (depois && atual ? { ...d, itens: [...atual.itens, ...d.itens] } : d));
    setTimeline(null);
  }
  async function consultarTimeline(id: string, depois?: string, focar = true) {
    const d = await consultar<TimelineProntuario>({
      tipo: "timeline",
      prontuarioId: id,
      ...(depois ? { depois } : {}),
    });
    setTimeline((atual) => (depois && atual ? { ...d, itens: [...atual.itens, ...d.itens] } : d));
    if (!depois && focar) requestAnimationFrame(() => linhaRef.current?.focus());
  }
  async function abrir() {
    const r = await mutacaoJson<{ id: string }>("/api/prontuario", "POST", {
      pacienteId,
      especialidade,
    });
    await listar();
    await consultarTimeline(r.id);
    setAviso("Prontuário disponível. A consulta foi registrada na auditoria.");
    requestAnimationFrame(() => avisoRef.current?.focus());
  }
  async function maisPacientes() {
    const d = await consultar<{ pacientes: Pessoa[]; proximo: string | null }>({
      tipo: "pacientes",
      especialidade,
      depois: proximoPaciente!,
    });
    setPacientes((atual) => [...atual, ...d.pacientes]);
    setProximoPaciente(d.proximo);
  }
  function enviar(e: FormEvent) {
    e.preventDefault();
    void executar(() => listar());
  }
  return (
    <section
      className={`painel-prontuario${inicial.pacienteContexto ? " painel-prontuario--contexto" : ""}`}
      aria-label="Consulta clínica"
      aria-busy={ocupado}
    >
      <aside className="orientacao-prontuario">
        <strong>Acesso clínico auditado</strong>
        <p>
          Cada consulta registra quem acessou e quando. A lista considera sua especialidade e o
          vínculo assistencial vigente.
        </p>
      </aside>
      <form className="filtro-prontuario" onSubmit={enviar}>
        {inicial.pacienteContexto ? (
          <div className="paciente-fixo-prontuario">
            <span>Paciente</span>
            <strong>{inicial.pacienteContexto.nome}</strong>
          </div>
        ) : (
          <div>
            <label htmlFor="prontuario-paciente">Paciente</label>
            <select
              id="prontuario-paciente"
              value={pacienteId}
              required
              disabled={ocupado || bloqueado || !pronto}
              onChange={(e) => {
                limpar();
                setPacienteId(e.target.value);
              }}
            >
              <option value="">Selecione um paciente</option>
              {pacientes.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.nome}
                </option>
              ))}
            </select>
          </div>
        )}
        <div>
          <label htmlFor="prontuario-especialidade">Especialidade</label>
          <select
            id="prontuario-especialidade"
            value={especialidade}
            disabled={ocupado || bloqueado || !pronto}
            onChange={(e) => {
              limpar();
              setEspecialidade(e.target.value as Especialidade);
            }}
          >
            {inicial.especialidades.map((e) => (
              <option key={e} value={e}>
                {nomes[e]}
              </option>
            ))}
          </select>
        </div>
        <button
          type="submit"
          className="primario-prontuario"
          disabled={ocupado || bloqueado || !pronto}
        >
          Consultar prontuários
        </button>
      </form>
      {!inicial.pacienteContexto && proximoPaciente && (
        <button
          type="button"
          disabled={ocupado || bloqueado || !pronto}
          onClick={() => void executar(maisPacientes)}
        >
          Carregar mais pacientes
        </button>
      )}
      {!pacientes.length && (
        <p className="vazio-pacientes">Nenhum paciente vinculado disponível para consulta.</p>
      )}
      {ocupado && <p role="status">Consultando acesso e registros…</p>}
      {erro && (
        <p className="erro-prontuario" role="alert" tabIndex={-1} ref={erroRef}>
          {erro}
        </p>
      )}
      {aviso && (
        <p className="sucesso-prontuario" role="status" tabIndex={-1} ref={avisoRef}>
          {aviso}
        </p>
      )}
      {lista && (
        <section aria-labelledby="prontuarios-disponiveis">
          <div className="titulo-prontuario">
            <div>
              <p className="especialidades">{nomes[especialidade]}</p>
              <h2 id="prontuarios-disponiveis">Prontuários disponíveis</h2>
              <p>{pacientes.find((p) => p.id === pacienteId)?.nome}</p>
            </div>
            <button
              type="button"
              disabled={ocupado || bloqueado}
              onClick={() => void executar(abrir)}
            >
              Abrir meu prontuário
            </button>
          </div>
          {!lista.itens.length && (
            <p className="vazio-pacientes">
              Nenhum prontuário disponível nesta consulta. Abra o seu prontuário para iniciar a
              linha do tempo.
            </p>
          )}
          <ul className="lista-prontuarios">
            {lista.itens.map((p) => (
              <li key={p.id}>
                <div>
                  <strong>{p.autorNome}</strong>
                  <p>Aberto em {data(p.criadoEm)}</p>
                </div>
                <button
                  type="button"
                  disabled={ocupado || bloqueado}
                  aria-pressed={timeline?.prontuario.id === p.id}
                  onClick={() => void executar(() => consultarTimeline(p.id))}
                >
                  Ver linha do tempo{" "}
                  <span className="somente-leitor">do prontuário aberto em {data(p.criadoEm)}</span>
                </button>
              </li>
            ))}
          </ul>
          {lista.proximo && (
            <button
              disabled={ocupado || bloqueado}
              type="button"
              onClick={() => void executar(() => listar(lista.proximo!))}
            >
              Mais prontuários
            </button>
          )}
        </section>
      )}
      {timeline && (
        <section className="timeline-prontuario" aria-labelledby="linha-clinica">
          <h2 id="linha-clinica" ref={linhaRef} tabIndex={-1}>
            Linha do tempo clínica
          </h2>
          <p>
            <strong>{timeline.prontuario.autorNome}</strong>
          </p>
          <p>
            Eventos de {nomes[timeline.prontuario.especialidade].toLocaleLowerCase("pt-BR")} deste
            prontuário, do mais recente ao mais antigo.
          </p>
          <details
            className="eventos-clinicos"
            open={timeline.prontuario.especialidade !== "fisioterapia"}
          >
            <summary>Eventos do prontuário · {timeline.itens.length} nesta página</summary>
            <ol>
              {timeline.itens.map((e) => (
                <li key={e.id}>
                  <time dateTime={e.criadoEm}>{data(e.criadoEm)}</time>
                  <strong>{eventos[e.tipo] ?? "Registro clínico"}</strong>
                </li>
              ))}
            </ol>
            {!timeline.itens.length && <p>Nenhum evento disponível nesta página.</p>}
            {timeline.proximo && (
              <button
                disabled={ocupado || bloqueado}
                type="button"
                onClick={() =>
                  void executar(() => consultarTimeline(timeline.prontuario.id, timeline.proximo!))
                }
              >
                Eventos anteriores
              </button>
            )}
          </details>
          {timeline.prontuario.especialidade === "fisioterapia" ? (
            <>
              <AvaliacoesFisioterapia
                key={timeline.prontuario.id}
                prontuarioId={timeline.prontuario.id}
                proprio={timeline.prontuario.autorUsuarioId === inicial.usuarioId}
                fuso={inicial.fuso}
                aoBloquear={setBloqueioAval}
                bloqueadoExternamente={bloqueioAcomp}
                aoAlterar={() => consultarTimeline(timeline.prontuario.id, undefined, false)}
              />
              <AcompanhamentoFisio
                key={`acomp-${timeline.prontuario.id}`}
                prontuarioId={timeline.prontuario.id}
                proprio={timeline.prontuario.autorUsuarioId === inicial.usuarioId}
                fuso={inicial.fuso}
                aoBloquear={setBloqueioAcomp}
                bloqueadoExternamente={bloqueioAval}
                aoAlterar={() => consultarTimeline(timeline.prontuario.id, undefined, false)}
              />
            </>
          ) : (
            <PsicologiaPainel
              key={`psi-${timeline.prontuario.id}`}
              prontuarioId={timeline.prontuario.id}
              fuso={inicial.fuso}
              aoBloquear={setBloqueioPsi}
              aoAlterar={() => consultarTimeline(timeline.prontuario.id, undefined, false)}
            />
          )}
        </section>
      )}
    </section>
  );
}
