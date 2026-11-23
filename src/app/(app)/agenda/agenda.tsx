"use client";
import { motivosBloqueio } from "@/modules/agenda/domain/apoio";
import Link from "next/link";
import { OperacoesSessao } from "./operacoes";
import type { ResultadoOperacao } from "@/modules/agenda/application/operacoes";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type FormEvent } from "react";
import { Botao, Dialogo, Selo, type Tom } from "@/shared/ui/componentes";
import { dataCivil } from "@/modules/pacientes/domain/datas";
import {
  somarDias,
  statusAgenda,
  type Calendario,
  type ItemCalendario,
} from "@/modules/agenda/domain/calendario";
type Filtros = {
  data: string;
  visao: "dia" | "semana";
  profissionalId: string;
  salaId: string;
  modalidade: string;
  status: string;
};
type Tipo = "profissional" | "sala";
type Opcoes = { itens: { id: string; nome: string }[]; depois: string | null };
const vazio: Opcoes = { itens: [], depois: null };
const assinar = (f: () => void) => {
  const m = window.matchMedia("(max-width: 47.99rem)");
  m.addEventListener("change", f);
  return () => m.removeEventListener("change", f);
};
const semMudancas = () => () => {};
const statusTexto: Record<string, string> = {
  agendado: "Agendado",
  confirmado: "Confirmado",
  compareceu: "Compareceu",
  faltou: "Faltou",
  cancelado: "Cancelado",
  remarcado: "Remarcado",
};
const tons: Record<string, Tom> = {
  agendado: "informacao",
  confirmado: "sucesso",
  compareceu: "sucesso",
  faltou: "aviso",
  cancelado: "neutro",
  remarcado: "aviso",
};
async function consultar<T>(url: string, signal?: AbortSignal): Promise<T> {
  const r = await fetch(url, { cache: "no-store", signal });
  const d = await r.json();
  if (!r.ok) throw new Error(d.erro ?? "Não foi possível carregar a agenda.");
  return d;
}
export function AgendaVisual({
  contexto,
}: {
  contexto: {
    hoje: string;
    fusoHorario: string;
    proprioProfissional: boolean;
    profissionalId: string | null;
  };
}) {
  const compacto = useSyncExternalStore(
    assinar,
    () => matchMedia("(max-width: 47.99rem)").matches,
    () => true,
  );
  const pronto = useSyncExternalStore(
    semMudancas,
    () => true,
    () => false,
  );
  const padrao: Filtros = {
    data: contexto.hoje,
    visao: "dia",
    profissionalId: contexto.proprioProfissional ? (contexto.profissionalId ?? "") : "",
    salaId: "",
    modalidade: "",
    status: "",
  };
  const [filtros, setFiltros] = useState(padrao),
    [rascunho, setRascunho] = useState(padrao),
    [revisao, setRevisao] = useState(0);
  const [expandirFiltros, setExpandirFiltros] = useState(false);
  const [resultado, setResultado] = useState<{ chave: string; dados: Calendario } | null>(null),
    [falha, setFalha] = useState<{ chave: string; texto: string } | null>(null);
  const [opcoes, setOpcoes] = useState<Record<Tipo, Opcoes>>({ profissional: vazio, sala: vazio }),
    [falhaOpcoes, setFalhaOpcoes] = useState(""),
    [carregandoOpcoes, setCarregandoOpcoes] = useState<Tipo | null>(null);
  const [selecionada, setSelecionada] = useState<ItemCalendario | null>(null),
    [mais, setMais] = useState(false),
    [erroMais, setErroMais] = useState("");
  const [link, setLink] = useState(""),
    [erroLink, setErroLink] = useState(""),
    [abrindo, setAbrindo] = useState(false);
  const sessaoAberta = useRef<string | null>(null),
    feedback = useRef<HTMLParagraphElement>(null);
  const [mensagem, setMensagem] = useState("");
  const solicitacaoLink = useRef(0);
  const visao = compacto ? "dia" : filtros.visao;
  const params = new URLSearchParams({ data: filtros.data, visao });
  for (const nome of ["profissionalId", "salaId", "modalidade", "status"] as const)
    if (filtros[nome]) params.set(nome, filtros[nome]);
  const consulta = params.toString(),
    chave = `${consulta}:${revisao}`;
  useEffect(() => {
    const controle = new AbortController();
    void consultar<Calendario>(`/api/agenda/calendario?${consulta}`, controle.signal)
      .then((dados) => {
        if (!controle.signal.aborted) {
          setResultado({ chave, dados });
          setFalha((f) => (f?.chave === chave ? null : f));
        }
      })
      .catch((e) => {
        if (!controle.signal.aborted)
          setFalha({ chave, texto: e instanceof Error ? e.message : "Agenda indisponível." });
      });
    return () => controle.abort();
  }, [consulta, chave]);
  useEffect(() => {
    const controle = new AbortController();
    void Promise.all(
      (["profissional", "sala"] as const).map(
        async (tipo) =>
          [
            tipo,
            await consultar<Opcoes>(`/api/agenda/configuracao?tipo=${tipo}`, controle.signal),
          ] as const,
      ),
    )
      .then((p) => {
        if (!controle.signal.aborted) setOpcoes(Object.fromEntries(p) as Record<Tipo, Opcoes>);
      })
      .catch(() => {
        if (!controle.signal.aborted)
          setFalhaOpcoes(
            "Não foi possível carregar os filtros. Use Atualizar para tentar novamente.",
          );
      });
    return () => controle.abort();
  }, [revisao]);
  const erro = falha?.chave === chave ? falha.texto : "",
    carregando = resultado?.chave !== chave && !erro;
  const dados = resultado?.chave === chave ? resultado.dados : null;
  const grupos = useMemo(() => {
    if (!dados) return [];
    const itens = dados.itens.map((i) => ({
      item: i,
      primeiro: dataCivil(new Date(i.inicio), dados.fusoHorario),
      ultimo: dataCivil(new Date(Date.parse(i.fim) - 1), dados.fusoHorario),
    }));
    return dados.dias.map((dia) => ({
      dia,
      itens: itens.filter((i) => i.primeiro <= dia && i.ultimo >= dia).map((i) => i.item),
    }));
  }, [dados]);
  const formatarDia = (d: string) =>
    new Intl.DateTimeFormat("pt-BR", {
      weekday: "long",
      day: "2-digit",
      month: "2-digit",
      timeZone: "UTC",
    }).format(new Date(d + "T12:00:00Z"));
  const hora = (d: string) =>
    new Intl.DateTimeFormat("pt-BR", {
      hour: "2-digit",
      minute: "2-digit",
      timeZone: contexto.fusoHorario,
    }).format(new Date(d));
  function navegar(n: number) {
    const data = n === 0 ? contexto.hoje : somarDias(filtros.data, n);
    if (data < "1900-01-01" || data > "2099-12-31") return;
    setFiltros((f) => ({ ...f, data }));
    setRascunho((r) => ({ ...r, data }));
  }
  function aplicar(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setFiltros({ ...rascunho, visao });
  }
  function atualizar() {
    setRevisao((r) => r + 1);
    setFalhaOpcoes("");
    setErroMais("");
  }
  async function maisOpcoes(tipo: Tipo) {
    setCarregandoOpcoes(tipo);
    setFalhaOpcoes("");
    try {
      const p = await consultar<Opcoes>(
        `/api/agenda/configuracao?tipo=${tipo}&depois=${opcoes[tipo].depois}`,
      );
      setOpcoes((o) => ({ ...o, [tipo]: { ...p, itens: [...o[tipo].itens, ...p.itens] } }));
    } catch {
      setFalhaOpcoes("Não foi possível carregar mais opções. Tente novamente.");
    } finally {
      setCarregandoOpcoes(null);
    }
  }
  async function carregarMais() {
    if (!dados?.depois) return;
    setMais(true);
    setErroMais("");
    try {
      const p = await consultar<Calendario>(
        `/api/agenda/calendario?${consulta}&depois=${dados.depois}`,
      );
      setResultado((r) =>
        r?.chave === chave ? { chave, dados: { ...p, itens: [...r.dados.itens, ...p.itens] } } : r,
      );
    } catch (e) {
      setErroMais(e instanceof Error ? e.message : "Não foi possível carregar mais sessões.");
    } finally {
      setMais(false);
    }
  }
  function selecionar(item: ItemCalendario) {
    setMensagem("");
    sessaoAberta.current = item.id;
    solicitacaoLink.current++;
    setSelecionada(item);
    setLink("");
    setErroLink("");
    setAbrindo(false);
  }
  function fechar() {
    sessaoAberta.current = null;
    solicitacaoLink.current++;
    setSelecionada(null);
    setLink("");
    setErroLink("");
    setAbrindo(false);
  }
  function operacaoSalva(r: ResultadoOperacao, novaData?: string) {
    const ativa = sessaoAberta.current === r.id;
    if (ativa) {
      fechar();
      if (novaData) {
        setFiltros((f) => ({ ...f, data: novaData, salaId: "", status: "" }));
        setRascunho((f) => ({ ...f, data: novaData, salaId: "", status: "" }));
      }
    }
    atualizar();
    setMensagem(
      novaData ? "Sessão remarcada. Filtros de sala e status foram limpos." : "Sessão atualizada.",
    );
    if (!sessaoAberta.current) setTimeout(() => feedback.current?.focus(), 0);
  }
  async function abrirLink() {
    if (!selecionada) return;
    const pedido = ++solicitacaoLink.current;
    setAbrindo(true);
    setErroLink("");
    try {
      const r = await consultar<{ url: string }>(
        `/api/agenda/sessoes/${selecionada.id}/teleatendimento`,
      );
      if (pedido === solicitacaoLink.current) setLink(r.url);
    } catch (e) {
      if (pedido === solicitacaoLink.current)
        setErroLink(e instanceof Error ? e.message : "Link indisponível.");
    } finally {
      if (pedido === solicitacaoLink.current) setAbrindo(false);
    }
  }
  return (
    <section className="agenda-visual" aria-label="Consulta da agenda">
      <p className="fuso-agenda">Horários da clínica · {contexto.fusoHorario}</p>
      <div className="barra-agenda">
        <div className="navegacao-agenda">
          <Botao
            aparencia="secundario"
            disabled={!pronto}
            onClick={() => navegar(visao === "dia" ? -1 : -7)}
          >
            {visao === "dia" ? "Dia anterior" : "Semana anterior"}
          </Botao>
          <Botao aparencia="discreto" disabled={!pronto} onClick={() => navegar(0)}>
            Hoje
          </Botao>
          <Botao
            aparencia="secundario"
            disabled={!pronto}
            onClick={() => navegar(visao === "dia" ? 1 : 7)}
          >
            {visao === "dia" ? "Próximo dia" : "Próxima semana"}
          </Botao>
        </div>
        {!compacto && (
          <div className="modo-agenda" role="group" aria-label="Visualização">
            <Botao
              aparencia={visao === "dia" ? "primario" : "secundario"}
              aria-pressed={visao === "dia"}
              onClick={() => {
                setFiltros((f) => ({ ...f, visao: "dia" }));
                setRascunho((r) => ({ ...r, visao: "dia" }));
              }}
            >
              Dia
            </Botao>
            <Botao
              aparencia={visao === "semana" ? "primario" : "secundario"}
              aria-pressed={visao === "semana"}
              onClick={() => {
                setFiltros((f) => ({ ...f, visao: "semana" }));
                setRascunho((r) => ({ ...r, visao: "semana" }));
              }}
            >
              Semana
            </Botao>
          </div>
        )}
      </div>
      <form className="filtros-agenda" onSubmit={aplicar}>
        <fieldset disabled={!pronto}>
          <legend>Filtrar atendimentos</legend>
          <div className="campos-agenda">
            <div className="campo-paciente">
              <label htmlFor="data-agenda">Data</label>
              <input
                id="data-agenda"
                type="date"
                min="1900-01-01"
                max="2099-12-31"
                required
                value={rascunho.data}
                onChange={(e) => setRascunho((r) => ({ ...r, data: e.target.value }))}
              />
            </div>
            <details
              className="opcoes-filtros-agenda"
              open={!compacto || expandirFiltros}
              onToggle={(e) => {
                if (compacto) setExpandirFiltros(e.currentTarget.open);
              }}
            >
              <summary>Profissional, sala e outros filtros</summary>
              <div className="campos-adicionais-agenda">
                {(["profissional", "sala"] as const).map((tipo) => (
                  <div className="campo-paciente" key={tipo}>
                    <label htmlFor={`filtro-${tipo}`}>
                      {tipo === "profissional" ? "Profissional" : "Sala"}
                    </label>
                    <select
                      id={`filtro-${tipo}`}
                      disabled={tipo === "profissional" && contexto.proprioProfissional}
                      value={rascunho[`${tipo}Id`]}
                      onChange={(e) =>
                        setRascunho((r) => ({ ...r, [`${tipo}Id`]: e.target.value }))
                      }
                    >
                      <option value="">
                        {tipo === "profissional" ? "Todos os profissionais" : "Todas as salas"}
                      </option>
                      {opcoes[tipo].itens.map((o) => (
                        <option key={o.id} value={o.id}>
                          {o.nome}
                        </option>
                      ))}
                    </select>
                    {opcoes[tipo].depois && (
                      <Botao
                        aparencia="discreto"
                        disabled={!!carregandoOpcoes}
                        onClick={() => void maisOpcoes(tipo)}
                      >
                        Mais {tipo === "profissional" ? "profissionais" : "salas"}
                      </Botao>
                    )}
                  </div>
                ))}
                <div className="campo-paciente">
                  <label htmlFor="filtro-modalidade">Modalidade</label>
                  <select
                    id="filtro-modalidade"
                    value={rascunho.modalidade}
                    onChange={(e) => setRascunho((r) => ({ ...r, modalidade: e.target.value }))}
                  >
                    <option value="">Todas</option>
                    <option value="presencial">Presencial</option>
                    <option value="online">Online</option>
                  </select>
                </div>
                <div className="campo-paciente">
                  <label htmlFor="filtro-status">Status</label>
                  <select
                    id="filtro-status"
                    value={rascunho.status}
                    onChange={(e) => setRascunho((r) => ({ ...r, status: e.target.value }))}
                  >
                    <option value="">Todos</option>
                    {statusAgenda.map((s) => (
                      <option key={s} value={s}>
                        {statusTexto[s]}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            </details>
          </div>
          <div className="acoes-filtros-agenda">
            <Botao type="submit">Aplicar filtros</Botao>
            <Botao
              aparencia="discreto"
              onClick={() => {
                setRascunho(padrao);
                setFiltros({ ...padrao, visao });
              }}
            >
              Limpar filtros
            </Botao>
            <Botao aparencia="secundario" onClick={atualizar}>
              Atualizar
            </Botao>
          </div>
        </fieldset>
      </form>
      {falhaOpcoes && (
        <p role="alert" className="erro-calendario">
          {falhaOpcoes}
        </p>
      )}
      {mensagem && (
        <p className="feedback-operacao" role="status" tabIndex={-1} ref={feedback}>
          {mensagem}
        </p>
      )}
      <div className="resultado-agenda" aria-busy={carregando}>
        <p role="status" aria-live="polite">
          {carregando
            ? "Carregando atendimentos…"
            : erro
              ? "Não foi possível carregar os atendimentos."
              : dados
                ? `${dados.itens.length} ${dados.depois ? "sessões carregadas · há mais resultados" : "sessões no período"}.`
                : ""}
        </p>
        {erro && (
          <div className="erro-calendario">
            <p role="alert">{erro}</p>
            <Botao onClick={atualizar}>Tentar novamente</Botao>
          </div>
        )}
        {dados && !erro && (
          <>
            <h2 className="periodo-agenda">
              {visao === "semana"
                ? `Semana de ${dados.dias[0].split("-").reverse().join("/")} a ${dados.dias.at(-1)!.split("-").reverse().join("/")}`
                : formatarDia(dados.dias[0])}
            </h2>
            <p className="ajuda-calendario">
              {dados.itens.length
                ? "Selecione uma sessão para ver os detalhes."
                : "Nenhuma sessão no período com os filtros atuais."}
            </p>
            {!!dados.bloqueios?.length && (
              <section className="bloqueios-calendario" aria-label="Horários bloqueados">
                <h3>Horários bloqueados</h3>
                <ul>
                  {dados.bloqueios.map((b) => (
                    <li key={b.id}>
                      <strong>
                        Bloqueado · {motivosBloqueio[b.motivo as keyof typeof motivosBloqueio]}
                      </strong>
                      <span>
                        {new Date(b.inicio).toLocaleString("pt-BR", {
                          timeZone: dados.fusoHorario,
                        })}{" "}
                        até{" "}
                        {new Date(b.fim).toLocaleString("pt-BR", { timeZone: dados.fusoHorario })}
                      </span>
                      <span>
                        {b.profissionalNome ?? "Sala"} · {b.salaNome ?? "Sem sala"}
                      </span>
                    </li>
                  ))}
                </ul>
                {dados.maisBloqueios && <p>Há mais bloqueios no período.</p>}
                <a href="/agenda/apoio">Gerenciar bloqueios e espera</a>
              </section>
            )}
            <div className={`dias-agenda ${visao === "semana" ? "dias-agenda--semana" : ""}`}>
              {grupos.map((g) => (
                <section
                  key={g.dia}
                  className={`dia-agenda ${g.dia === contexto.hoje ? "dia-agenda--hoje" : ""}`}
                  aria-label={formatarDia(g.dia)}
                >
                  <h3>
                    {formatarDia(g.dia)}
                    {g.dia === contexto.hoje && <span>Hoje</span>}
                  </h3>
                  {g.itens.length ? (
                    <ol className="sessoes-agenda">
                      {g.itens.map((s) => (
                        <li key={s.id}>
                          <button
                            className="sessao-agenda"
                            type="button"
                            onClick={() => selecionar(s)}
                          >
                            <span className="horario-sessao">
                              {hora(s.inicio)}–{hora(s.fim)}
                            </span>
                            <strong>{s.pacienteNome ?? "Paciente com acesso restrito"}</strong>
                            <span>{s.servicoNome}</span>
                            <span>{s.profissionalNome}</span>
                            <span>
                              {s.modalidade === "online" ? "Online" : (s.salaNome ?? "Presencial")}
                            </span>
                            <Selo tom={tons[s.status] ?? "neutro"}>
                              {statusTexto[s.status] ?? s.status}
                            </Selo>
                          </button>
                        </li>
                      ))}
                    </ol>
                  ) : (
                    <p className="vazio-dia">
                      {visao === "semana"
                        ? "Sem sessões."
                        : "Nenhuma sessão neste dia com os filtros atuais."}
                    </p>
                  )}
                </section>
              ))}
            </div>
            {erroMais && <p role="alert">{erroMais}</p>}
            {dados.depois && (
              <Botao disabled={mais} onClick={() => void carregarMais()}>
                {mais ? "Carregando…" : "Carregar mais sessões do período"}
              </Botao>
            )}
          </>
        )}
      </div>
      <Dialogo
        aberto={!!selecionada}
        titulo="Detalhes da sessão"
        descricao="Confira os dados administrativos do atendimento."
        aoFechar={fechar}
      >
        {selecionada && (
          <>
            <Selo tom={tons[selecionada.status] ?? "neutro"}>
              {statusTexto[selecionada.status] ?? selecionada.status}
            </Selo>
            <dl className="detalhes-calendario">
              <dt>Paciente</dt>
              <dd>{selecionada.pacienteNome ?? "Acesso restrito ao cadastro"}</dd>
              <dt>Atendimento</dt>
              <dd>{selecionada.servicoNome}</dd>
              <dt>Profissional</dt>
              <dd>{selecionada.profissionalNome}</dd>
              <dt>Horário</dt>
              <dd>
                {formatarDia(dataCivil(new Date(selecionada.inicio), contexto.fusoHorario))},{" "}
                {hora(selecionada.inicio)}–{hora(selecionada.fim)}
              </dd>
              <dt>Local</dt>
              <dd>{selecionada.modalidade === "online" ? "Online" : selecionada.salaNome}</dd>
            </dl>
            {selecionada.pacienteNome && <Link href="/pacientes">Acessar pacientes</Link>}
            {selecionada.modalidade === "online" &&
              selecionada.profissionalId === contexto.profissionalId &&
              selecionada.pacienteNome && (
                <div>
                  <Botao disabled={abrindo} onClick={() => void abrirLink()}>
                    Consultar link online
                  </Botao>
                  {erroLink && <p role="alert">{erroLink}</p>}
                  {link && (
                    <a
                      href={link}
                      target="_blank"
                      rel="noopener noreferrer"
                      referrerPolicy="no-referrer"
                    >
                      Abrir sala online
                    </a>
                  )}
                </div>
              )}
            <OperacoesSessao
              key={selecionada.id}
              sessaoId={selecionada.id}
              aoSalvar={operacaoSalva}
            />
            <Botao aparencia="secundario" onClick={fechar}>
              Voltar à agenda
            </Botao>
          </>
        )}
      </Dialogo>
    </section>
  );
}
