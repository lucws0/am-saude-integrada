"use client";
import { useEffect, useRef, useState, useSyncExternalStore, type FormEvent } from "react";
import { Botao, Dialogo, Selo } from "@/shared/ui/componentes";
import { mutacaoJson } from "@/shared/http/cliente";
import type { ListaEspera } from "@/modules/agenda/application/espera";
import type { ResultadoApoio } from "@/modules/agenda/application/apoio-comum";
import {
  Historico,
  Preferencias,
  preferenciasDados,
  useLeitura,
  hora,
  prioridade,
  statusEspera,
  dias,
  type PreferenciasForm,
  type Opcoes,
} from "./comum";
type Item = ListaEspera["itens"][number];
const semMudancas = () => () => {};
export function Espera({
  fuso,
  admin,
  pacientes,
  servicos,
  salas,
  aoConcluir,
}: {
  fuso: string;
  admin: boolean;
  pacientes: Opcoes;
  servicos: Opcoes;
  salas: Opcoes;
  aoConcluir: (s: string) => void;
}) {
  const pronto = useSyncExternalStore(
    semMudancas,
    () => true,
    () => false,
  );
  const [listas, setListas] = useState({
    paciente: pacientes,
    profissional: { itens: [], depois: null } as Opcoes,
    servico: servicos,
    sala: salas,
  });
  const [novo, setNovo] = useState({
    paciente: "",
    profissional: "",
    servico: "",
    modalidade: "presencial",
    prioridade: "2",
  });
  const [prefs, setPrefs] = useState<PreferenciasForm>({
    dias: [1, 2, 3, 4, 5],
    inicio: "08:00",
    fim: "18:00",
    ate: "",
  });
  const [ocupado, setOcupado] = useState(false),
    [erro, setErro] = useState(""),
    [revisao, setRevisao] = useState(0),
    [filtro, setFiltro] = useState("abertas"),
    [cursor, setCursor] = useState("");
  const [selecao, setSelecao] = useState<{
    item: Item;
    acao: "alterar" | "converter" | "historico";
  } | null>(null);
  const chave = useRef<string | null>(null),
    alerta = useRef<HTMLParagraphElement>(null),
    cadastro = useRef<HTMLDetailsElement>(null);
  const r = useLeitura<ListaEspera>(
    `/api/agenda/apoio?tipo=espera&status=${filtro}${cursor ? `&depois=${cursor}` : ""}`,
    revisao,
  );
  function falhar(e: unknown) {
    setErro(e instanceof Error ? e.message : "Não foi possível concluir.");
    setTimeout(() => alerta.current?.focus(), 0);
  }
  function atualizar() {
    setCursor("");
    setRevisao((n) => n + 1);
  }
  async function carregar(tipo: keyof typeof listas, pacienteId = novo.paciente, mais = false) {
    setOcupado(true);
    setErro("");
    try {
      const p = await mutacaoJson<Opcoes>("/api/agenda/sessoes/opcoes", "POST", {
        tipo,
        ...(tipo === "profissional" ? { pacienteId } : {}),
        ...(mais && listas[tipo].depois ? { depois: listas[tipo].depois } : {}),
      });
      setListas((s) => ({
        ...s,
        [tipo]: { ...p, itens: mais ? [...s[tipo].itens, ...p.itens] : p.itens },
      }));
    } catch (e) {
      falhar(e);
    } finally {
      setOcupado(false);
    }
  }
  async function criar(e: FormEvent) {
    e.preventDefault();
    if (ocupado) return;
    setOcupado(true);
    setErro("");
    try {
      chave.current ??= crypto.randomUUID();
      await mutacaoJson("/api/agenda/apoio", "POST", {
        acao: "criar_espera",
        dados: {
          chavePedido: chave.current,
          pacienteId: novo.paciente,
          profissionalId: novo.profissional,
          servicoId: novo.servico,
          modalidade: novo.modalidade,
          prioridade: Number(novo.prioridade),
          preferencias: preferenciasDados(prefs),
        },
      });
      chave.current = null;
      setNovo({
        paciente: "",
        profissional: "",
        servico: "",
        modalidade: "presencial",
        prioridade: "2",
      });
      setPrefs({ dias: [1, 2, 3, 4, 5], inicio: "08:00", fim: "18:00", ate: "" });
      if (cadastro.current) cadastro.current.open = false;
      atualizar();
      aoConcluir("Paciente incluído na lista de espera.");
    } catch (e) {
      falhar(e);
    } finally {
      setOcupado(false);
    }
  }
  const rotulos = {
    paciente: "Paciente da espera",
    profissional: "Profissional da espera",
    servico: "Serviço da espera",
  };
  return (
    <section aria-labelledby="titulo-espera">
      <h2 id="titulo-espera">Lista de espera</h2>
      <p>
        A lista segue prioridade administrativa e ordem de entrada. As preferências são
        interpretadas em {fuso}.
      </p>
      {erro && (
        <p className="erro-agendamento" role="alert" ref={alerta} tabIndex={-1}>
          {erro}
        </p>
      )}
      <details className="painel-paciente nova-espera" ref={cadastro}>
        <summary>Incluir paciente na espera</summary>
        <form
          onSubmit={criar}
          onChange={() => {
            chave.current = null;
          }}
          aria-busy={ocupado}
        >
          <fieldset disabled={ocupado || !pronto}>
            <legend>Paciente e atendimento</legend>
            <div className="grade-agendamento">
              {(["paciente", "profissional", "servico"] as const).map((tipo) => (
                <div className="campo-paciente" key={tipo}>
                  <label htmlFor={`espera-${tipo}`}>{rotulos[tipo]} *</label>
                  <select
                    id={`espera-${tipo}`}
                    required
                    disabled={tipo === "profissional" && !novo.paciente}
                    value={novo[tipo]}
                    onChange={(e) => {
                      const v = e.target.value;
                      setNovo((f) => ({
                        ...f,
                        [tipo]: v,
                        ...(tipo === "paciente" ? { profissional: "" } : {}),
                      }));
                      if (tipo === "paciente") {
                        setListas((s) => ({ ...s, profissional: { itens: [], depois: null } }));
                        if (v) void carregar("profissional", v);
                      }
                    }}
                  >
                    <option value="">
                      Selecione{" "}
                      {tipo === "profissional" && !novo.paciente
                        ? "primeiro o paciente"
                        : "uma opção"}
                    </option>
                    {listas[tipo].itens.map((p) => (
                      <option value={p.id} key={p.id}>
                        {p.nome}
                      </option>
                    ))}
                  </select>
                  {listas[tipo].depois && (
                    <Botao
                      aparencia="discreto"
                      onClick={() => void carregar(tipo, novo.paciente, true)}
                    >
                      Mais opções de {tipo}
                    </Botao>
                  )}
                </div>
              ))}
              <div className="campo-paciente">
                <label htmlFor="espera-modalidade">Modalidade da espera</label>
                <select
                  id="espera-modalidade"
                  value={novo.modalidade}
                  onChange={(e) => setNovo((f) => ({ ...f, modalidade: e.target.value }))}
                >
                  <option value="presencial">Presencial</option>
                  <option value="online">Online</option>
                </select>
              </div>
              <div className="campo-paciente">
                <label htmlFor="espera-prioridade">Prioridade administrativa</label>
                <select
                  id="espera-prioridade"
                  value={novo.prioridade}
                  onChange={(e) => setNovo((f) => ({ ...f, prioridade: e.target.value }))}
                >
                  {[3, 2, 1].map((n) => (
                    <option key={n} value={n}>
                      {prioridade(n)}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <Preferencias valor={prefs} alterar={setPrefs} prefixo="nova-pref" />
            <Botao type="submit">{ocupado ? "Salvando…" : "Incluir na espera"}</Botao>
          </fieldset>
        </form>
      </details>
      <div className="filtros-apoio">
        <div className="campo-paciente">
          <label htmlFor="filtrar-espera">Status da lista de espera</label>
          <select
            id="filtrar-espera"
            value={filtro}
            onChange={(e) => {
              setFiltro(e.target.value);
              setCursor("");
            }}
          >
            <option value="abertas">Abertas</option>
            <option value="todas">Todos os status</option>
            {Object.entries(statusEspera).map(([v, n]) => (
              <option key={v} value={v}>
                {n}
              </option>
            ))}
          </select>
        </div>
        <Botao aparencia="secundario" onClick={atualizar}>
          Atualizar espera
        </Botao>
      </div>
      {!r ? (
        <p role="status">Carregando lista de espera…</p>
      ) : r.erro ? (
        <p role="alert">{r.erro}</p>
      ) : (
        <>
          <p role="status">
            {r.dados?.itens.length
              ? r.dados.itens.length === 1
                ? "1 paciente nesta página"
                : `${r.dados.itens.length} pacientes nesta página`
              : "Nenhum paciente neste filtro de espera."}
          </p>
          <ul className="lista-apoio">
            {r.dados?.itens.map((o) => (
              <li key={o.id} className="item-espera">
                <div className="selos-apoio">
                  <Selo tom={o.prioridade === 3 ? "aviso" : "neutro"}>
                    Prioridade {prioridade(o.prioridade).toLowerCase()}
                  </Selo>
                  <Selo>{statusEspera[o.status]}</Selo>
                </div>
                <h3>{o.pacienteNome}</h3>
                <p>
                  {o.profissionalNome} · {o.servicoNome} ·{" "}
                  {o.modalidade === "online" ? "Online" : "Presencial"}
                </p>
                <p>
                  {o.preferencias.diasSemana.map((n) => dias[n]).join(", ")} ·{" "}
                  {hora(o.preferencias.inicioMin)} até{" "}
                  {o.preferencias.fimMin === 1440 ? "24:00" : hora(o.preferencias.fimMin)}
                  {o.preferencias.ate
                    ? ` · limite ${o.preferencias.ate.split("-").reverse().join("/")}`
                    : ""}
                </p>
                <div className="acoes-apoio">
                  {["aguardando", "contatado"].includes(o.status) && (
                    <>
                      <Botao
                        disabled={ocupado}
                        onClick={() => {
                          setErro("");
                          setSelecao({ item: o, acao: "converter" });
                        }}
                      >
                        Agendar sessão da espera
                      </Botao>
                      <Botao
                        disabled={ocupado}
                        aparencia="secundario"
                        onClick={() => {
                          setErro("");
                          setSelecao({ item: o, acao: "alterar" });
                        }}
                      >
                        Alterar espera
                      </Botao>
                    </>
                  )}
                  <Botao
                    disabled={ocupado}
                    aparencia="discreto"
                    onClick={() => setSelecao({ item: o, acao: "historico" })}
                  >
                    Ver histórico da espera
                  </Botao>
                </div>
              </li>
            ))}
          </ul>
          {r.dados?.depois && (
            <Botao aparencia="secundario" onClick={() => setCursor(r.dados!.depois!)}>
              Próxima página da espera
            </Botao>
          )}
          {cursor && (
            <Botao aparencia="discreto" onClick={() => setCursor("")}>
              Primeira página
            </Botao>
          )}
        </>
      )}
      {selecao && (
        <Dialogo
          aberto
          titulo={
            selecao.acao === "converter"
              ? "Agendar sessão da espera"
              : selecao.acao === "alterar"
                ? "Alterar espera"
                : "Histórico da espera"
          }
          descricao={`${selecao.item.pacienteNome} · ${selecao.item.profissionalNome}`}
          aoFechar={() => setSelecao(null)}
        >
          {selecao.acao === "historico" ? (
            <Historico recurso="espera" id={selecao.item.id} fuso={fuso} />
          ) : (
            <OperacaoEspera
              key={`${selecao.item.id}:${selecao.acao}`}
              item={selecao.item}
              acao={selecao.acao}
              admin={admin}
              fuso={fuso}
              salas={listas.sala}
              ocupado={ocupado}
              ocupar={setOcupado}
              aoErroFora={falhar}
              aoSalvar={(texto) => {
                setSelecao(null);
                atualizar();
                aoConcluir(texto);
              }}
            />
          )}
        </Dialogo>
      )}
    </section>
  );
}
function OperacaoEspera({
  item,
  acao,
  admin,
  fuso,
  salas,
  ocupado,
  ocupar,
  aoSalvar,
  aoErroFora,
}: {
  item: Item;
  acao: "alterar" | "converter";
  admin: boolean;
  fuso: string;
  salas: Opcoes;
  ocupado: boolean;
  ocupar: (v: boolean) => void;
  aoSalvar: (s: string) => void;
  aoErroFora: (e: unknown) => void;
}) {
  const [form, setForm] = useState({
      status: item.status,
      prioridade: String(item.prioridade),
      inicio: "",
      sala: "",
      duracao: "",
      link: "",
      motivo: "",
      excecao: "",
    }),
    [prefs, setPrefs] = useState<PreferenciasForm>({
      dias: item.preferencias.diasSemana,
      inicio: hora(item.preferencias.inicioMin),
      fim: hora(item.preferencias.fimMin),
      ate: item.preferencias.ate ?? "",
    }),
    [rooms, setRooms] = useState(salas),
    [erro, setErro] = useState("");
  const chave = useRef<string | null>(null),
    alerta = useRef<HTMLParagraphElement>(null);
  const vivo = useRef(true);
  useEffect(() => {
    vivo.current = true;
    return () => {
      vivo.current = false;
    };
  }, []);
  async function enviar(e: FormEvent) {
    e.preventDefault();
    if (ocupado) return;
    ocupar(true);
    setErro("");
    try {
      chave.current ??= crypto.randomUUID();
      const d = {
        id: item.id,
        versao: item.versao,
        chavePedido: chave.current,
        motivo: form.motivo,
        ...(acao === "alterar"
          ? {
              status: form.status,
              prioridade: Number(form.prioridade),
              preferencias: preferenciasDados(prefs),
            }
          : {
              inicio: new Date(form.inicio).toISOString(),
              ...(form.duracao ? { duracaoMin: Number(form.duracao) } : {}),
              ...(item.modalidade === "online"
                ? { linkTeleatendimento: form.link }
                : { salaId: form.sala }),
              ...(form.excecao ? { motivoExcecao: form.excecao } : {}),
            }),
      };
      await mutacaoJson<ResultadoApoio>("/api/agenda/apoio", "POST", {
        acao: acao === "alterar" ? "alterar_espera" : "converter_espera",
        dados: d,
      });
      aoSalvar(
        acao === "alterar"
          ? "Espera atualizada e registrada no histórico."
          : "Espera convertida em sessão. Consulte o horário na agenda.",
      );
    } catch (e) {
      if (vivo.current) {
        setErro(e instanceof Error ? e.message : "Não foi possível salvar.");
        setTimeout(() => alerta.current?.focus(), 0);
      } else {
        setErro(e instanceof Error ? e.message : "Não foi possível salvar.");
        aoErroFora(e);
      }
    } finally {
      ocupar(false);
    }
  }
  return (
    <form
      onSubmit={enviar}
      onChange={() => {
        chave.current = null;
      }}
      aria-busy={ocupado}
    >
      {erro && (
        <p role="alert" className="erro-agendamento" ref={alerta} tabIndex={-1}>
          {erro}
        </p>
      )}
      {acao === "converter" && (
        <p className="resumo-preferencia">
          Preferência: {item.preferencias.diasSemana.map((n) => dias[n]).join(", ")} ·{" "}
          {hora(item.preferencias.inicioMin)} até{" "}
          {item.preferencias.fimMin === 1440 ? "24:00" : hora(item.preferencias.fimMin)} ({fuso})
          {item.preferencias.ate
            ? ` · data limite ${item.preferencias.ate.split("-").reverse().join("/")}`
            : ""}
        </p>
      )}
      <fieldset disabled={ocupado}>
        <legend>{acao === "alterar" ? "Status e preferências" : "Horário para confirmação"}</legend>
        <div className="grade-agendamento">
          {acao === "alterar" ? (
            <>
              <div className="campo-paciente">
                <label htmlFor="editar-espera-status">Novo status da espera</label>
                <select
                  id="editar-espera-status"
                  value={form.status}
                  onChange={(e) => setForm((f) => ({ ...f, status: e.target.value }))}
                >
                  {["aguardando", "contatado", "cancelado"].map((v) => (
                    <option key={v} value={v}>
                      {statusEspera[v]}
                    </option>
                  ))}
                </select>
              </div>
              <div className="campo-paciente">
                <label htmlFor="editar-espera-prioridade">Nova prioridade administrativa</label>
                <select
                  id="editar-espera-prioridade"
                  value={form.prioridade}
                  onChange={(e) => setForm((f) => ({ ...f, prioridade: e.target.value }))}
                >
                  {[3, 2, 1].map((n) => (
                    <option value={n} key={n}>
                      {prioridade(n)}
                    </option>
                  ))}
                </select>
              </div>
            </>
          ) : (
            <>
              <div className="campo-paciente">
                <label htmlFor="converter-inicio">Início da sessão da espera *</label>
                <input
                  id="converter-inicio"
                  type="datetime-local"
                  required
                  value={form.inicio}
                  onChange={(e) => setForm((f) => ({ ...f, inicio: e.target.value }))}
                />
              </div>
              <div className="campo-paciente">
                <label htmlFor="converter-duracao">Duração em minutos</label>
                <input
                  id="converter-duracao"
                  type="number"
                  min={5}
                  max={240}
                  value={form.duracao}
                  onChange={(e) => setForm((f) => ({ ...f, duracao: e.target.value }))}
                />
                <p className="ajuda-agendamento">Em branco, usa o padrão do serviço.</p>
              </div>
              {item.modalidade === "presencial" ? (
                <div className="campo-paciente">
                  <label htmlFor="converter-sala">Sala para a sessão *</label>
                  <select
                    id="converter-sala"
                    required
                    value={form.sala}
                    onChange={(e) => setForm((f) => ({ ...f, sala: e.target.value }))}
                  >
                    <option value="">Selecione uma sala</option>
                    {rooms.itens.map((s) => (
                      <option value={s.id} key={s.id}>
                        {s.nome}
                      </option>
                    ))}
                  </select>
                  {rooms.depois && (
                    <Botao
                      aparencia="discreto"
                      onClick={async () => {
                        ocupar(true);
                        try {
                          const p = await mutacaoJson<Opcoes>(
                            "/api/agenda/sessoes/opcoes",
                            "POST",
                            { tipo: "sala", depois: rooms.depois },
                          );
                          setRooms((s) => ({ ...p, itens: [...s.itens, ...p.itens] }));
                        } catch (e) {
                          setErro(e instanceof Error ? e.message : "Falha ao carregar salas.");
                        } finally {
                          ocupar(false);
                        }
                      }}
                    >
                      Mais salas para converter
                    </Botao>
                  )}
                </div>
              ) : (
                <div className="campo-paciente">
                  <label htmlFor="converter-link">Link HTTPS do teleatendimento *</label>
                  <input
                    id="converter-link"
                    type="url"
                    required
                    maxLength={2048}
                    value={form.link}
                    onChange={(e) => setForm((f) => ({ ...f, link: e.target.value }))}
                  />
                </div>
              )}
            </>
          )}
          <div className="campo-paciente">
            <label htmlFor="espera-justificativa">Justificativa administrativa *</label>
            <textarea
              id="espera-justificativa"
              required
              minLength={10}
              maxLength={200}
              value={form.motivo}
              onChange={(e) => setForm((f) => ({ ...f, motivo: e.target.value }))}
            />
            <p className="ajuda-agendamento">Sem conteúdo clínico.</p>
          </div>
        </div>
        {acao === "alterar" ? (
          <Preferencias valor={prefs} alterar={setPrefs} prefixo="editar-pref" />
        ) : (
          <>
            <p className="ajuda-agendamento">
              Informe o horário do dispositivo ({Intl.DateTimeFormat().resolvedOptions().timeZone}).
              A sessão deve caber nas preferências em {fuso}; disponibilidade e conflitos serão
              conferidos ao confirmar.
            </p>
            {admin && (
              <details className="excecao-apoio">
                <summary>Autorizar disponibilidade excepcional</summary>
                <div className="campo-paciente">
                  <label htmlFor="converter-excecao">Justificativa para horário excepcional</label>
                  <input
                    id="converter-excecao"
                    minLength={10}
                    maxLength={200}
                    value={form.excecao}
                    onChange={(e) => setForm((f) => ({ ...f, excecao: e.target.value }))}
                  />
                </div>
              </details>
            )}
          </>
        )}
        <Botao type="submit">
          {ocupado
            ? "Salvando…"
            : acao === "alterar"
              ? "Salvar espera"
              : "Confirmar sessão da espera"}
        </Botao>
      </fieldset>
    </form>
  );
}
