"use client";
import { useEffect, useRef, useState, type FormEvent } from "react";
import type { DetalheOperacao, ResultadoOperacao } from "@/modules/agenda/application/operacoes";
import { mutacaoJson } from "@/shared/http/cliente";
import { Botao } from "@/shared/ui/componentes";
import { dataCivil } from "@/modules/pacientes/domain/datas";
function dataLocal(iso: string) {
  const d = new Date(iso),
    p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}
async function ler<T>(url: string, signal?: AbortSignal) {
  const r = await fetch(url, { cache: "no-store", signal });
  const d = await r.json();
  if (!r.ok) throw new Error(d.erro ?? "Operação indisponível.");
  return d as T;
}
type Salas = { itens: { id: string; nome: string; ativo: boolean }[]; depois: string | null };
export function OperacoesSessao({
  sessaoId,
  aoSalvar,
}: {
  sessaoId: string;
  aoSalvar: (r: ResultadoOperacao, novaData?: string) => void;
}) {
  const [dados, setDados] = useState<DetalheOperacao | null>(null),
    [erro, setErro] = useState(""),
    [revisao, setRevisao] = useState(0),
    [ocupado, setOcupado] = useState(false),
    [escolha, setEscolha] = useState("");
  const [form, setForm] = useState({ inicio: "", duracao: "", sala: "", motivo: "", excecao: "" });
  const [salas, setSalas] = useState<Salas | null>(null),
    [erroSalas, setErroSalas] = useState(""),
    [maisSalas, setMaisSalas] = useState(false);
  const chave = useRef<string | null>(null),
    alerta = useRef<HTMLParagraphElement>(null),
    seletor = useRef<HTMLSelectElement>(null);
  useEffect(() => {
    const c = new AbortController();
    void ler<DetalheOperacao>(`/api/agenda/sessoes/${sessaoId}/operacao`, c.signal)
      .then((d) => {
        if (c.signal.aborted) return;
        setDados(d);
        setErro("");
        setEscolha("");
        chave.current = null;
        setForm({
          inicio: dataLocal(d.inicio),
          duracao: String(d.duracaoMin),
          sala: d.salaId ?? "",
          motivo: "",
          excecao: "",
        });
      })
      .catch((e) => {
        if (!c.signal.aborted) setErro(e instanceof Error ? e.message : "Operação indisponível.");
      });
    return () => c.abort();
  }, [sessaoId, revisao]);
  useEffect(() => {
    if (escolha !== "remarcar" || dados?.modalidade !== "presencial") return;
    const c = new AbortController();
    void ler<Salas>("/api/agenda/configuracao?tipo=sala", c.signal)
      .then((p) => {
        if (!c.signal.aborted) {
          setSalas(p);
          setErroSalas("");
        }
      })
      .catch(() => {
        if (!c.signal.aborted)
          setErroSalas("Não foi possível carregar as salas. Volte aos detalhes e tente novamente.");
      });
    return () => c.abort();
  }, [escolha, dados?.modalidade]);
  const acao = dados?.acoes.find(
    (a) => (a.acao === "remarcar" ? a.acao : `${a.acao}:${a.status}`) === escolha,
  );
  const motivoObrigatorio =
    !!acao &&
    (acao.acao !== "alterar_status" ||
      ["agendado", "faltou", "cancelado"].includes(acao.status ?? ""));
  function falhar(e: unknown) {
    setErro(e instanceof Error ? e.message : "Não foi possível salvar. Tente novamente.");
    setTimeout(() => alerta.current?.focus(), 0);
  }
  async function salvar(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!dados || !acao || ocupado) return;
    setOcupado(true);
    setErro("");
    try {
      chave.current ??= crypto.randomUUID();
      const inicio = acao.acao === "remarcar" ? new Date(form.inicio).toISOString() : undefined;
      const pedido = {
        chavePedido: chave.current,
        versao: dados.versao,
        acao: acao.acao,
        ...(form.motivo ? { motivo: form.motivo } : {}),
        ...(acao.acao === "remarcar"
          ? {
              destino: {
                inicio,
                duracaoMin: Number(form.duracao),
                ...(dados.modalidade === "presencial" ? { salaId: form.sala } : {}),
                ...(form.excecao ? { motivoExcecao: form.excecao } : {}),
              },
            }
          : { status: acao.status }),
      };
      const r = await mutacaoJson<ResultadoOperacao>(
        `/api/agenda/sessoes/${sessaoId}/operacao`,
        "PATCH",
        pedido,
      );
      aoSalvar(r, inicio ? dataCivil(new Date(inicio), dados.fusoHorario) : undefined);
    } catch (e) {
      falhar(e);
    } finally {
      setOcupado(false);
    }
  }
  async function carregarSalas() {
    if (!salas?.depois) return;
    setMaisSalas(true);
    try {
      const p = await ler<Salas>(`/api/agenda/configuracao?tipo=sala&depois=${salas.depois}`);
      setSalas((s) => (s ? { ...p, itens: [...s.itens, ...p.itens] } : p));
      setErroSalas("");
    } catch (e) {
      falhar(e);
    } finally {
      setMaisSalas(false);
    }
  }
  function cancelar() {
    setEscolha("");
    setErro("");
    chave.current = null;
    setForm((f) => ({
      ...f,
      motivo: "",
      excecao: "",
      inicio: dados ? dataLocal(dados.inicio) : "",
      duracao: String(dados?.duracaoMin ?? 50),
      sala: dados?.salaId ?? "",
    }));
    setTimeout(() => seletor.current?.focus(), 0);
  }
  return (
    <section className="operacoes-sessao" aria-label="Alterar sessão">
      <h3>Alterar sessão</h3>
      {erro && (
        <p className="erro-calendario" role="alert" tabIndex={-1} ref={alerta}>
          {erro}
        </p>
      )}
      {dados?.serie && (
        <p>
          <a
            href={`/agenda/series/${dados.serie.id}?aPartirDe=${encodeURIComponent(dados.serie.identidadeOriginal)}`}
          >
            Revisar esta e próximas sessões da série
          </a>
        </p>
      )}
      {!dados ? (
        <>
          <p role="status">
            {erro
              ? "Confira seu acesso para alterar esta sessão."
              : "Carregando ações disponíveis…"}
          </p>
          {erro && (
            <Botao aparencia="secundario" onClick={() => setRevisao((r) => r + 1)}>
              Recarregar ações
            </Botao>
          )}
        </>
      ) : dados.acoes.length === 0 ? (
        <p>Nenhuma alteração disponível para o status e horário atuais.</p>
      ) : (
        <form
          onSubmit={salvar}
          onChange={() => {
            chave.current = null;
          }}
          aria-busy={ocupado}
        >
          <fieldset disabled={ocupado}>
            <legend>Ação administrativa</legend>
            <div className="campo-paciente">
              <label htmlFor="acao-sessao">O que deseja fazer?</label>
              <select
                id="acao-sessao"
                ref={seletor}
                required
                value={escolha}
                onChange={(e) => {
                  setEscolha(e.target.value);
                  setErro("");
                  setForm((f) => ({ ...f, motivo: "", excecao: "" }));
                }}
              >
                <option value="">Selecione uma ação</option>
                {dados.acoes.map((a) => {
                  const valor = a.acao === "remarcar" ? a.acao : `${a.acao}:${a.status}`;
                  return (
                    <option key={valor} value={valor}>
                      {a.rotulo}
                    </option>
                  );
                })}
              </select>
            </div>
            {acao && (
              <>
                <p className="explicacao-operacao">
                  {acao.acao === "remarcar"
                    ? "A sessão original ficará no histórico e será substituída pelo novo horário."
                    : acao.acao === "corrigir"
                      ? "A correção ficará registrada com sua identificação e justificativa, preservando o histórico."
                      : acao.status === "cancelado"
                        ? "O horário será liberado. O cancelamento não pode ser desfeito por esta ação."
                        : "O status será atualizado e registrado no histórico."}
                </p>
                {acao.acao === "remarcar" && (
                  <>
                    <div className="grade-edicao-sessao">
                      <div className="campo-paciente">
                        <label htmlFor="novo-inicio-sessao">Novo início</label>
                        <input
                          id="novo-inicio-sessao"
                          type="datetime-local"
                          required
                          value={form.inicio}
                          onChange={(e) => setForm((f) => ({ ...f, inicio: e.target.value }))}
                          aria-describedby="fuso-edicao"
                        />
                      </div>
                      <div className="campo-paciente">
                        <label htmlFor="duracao-edicao">Duração em minutos</label>
                        <input
                          id="duracao-edicao"
                          type="number"
                          min={5}
                          max={240}
                          required
                          value={form.duracao}
                          onChange={(e) => setForm((f) => ({ ...f, duracao: e.target.value }))}
                        />
                      </div>
                      {dados.modalidade === "presencial" && (
                        <div className="campo-paciente">
                          <label htmlFor="sala-edicao">Sala do atendimento</label>
                          <select
                            id="sala-edicao"
                            required
                            value={form.sala}
                            onChange={(e) => setForm((f) => ({ ...f, sala: e.target.value }))}
                          >
                            {dados.salaId && !salas?.itens.some((s) => s.id === dados.salaId) && (
                              <option value={dados.salaId}>{dados.salaNome ?? "Sala atual"}</option>
                            )}
                            <option value="">Selecione uma sala</option>
                            {salas?.itens.map((s) => (
                              <option value={s.id} key={s.id} disabled={!s.ativo}>
                                {s.nome}
                                {s.ativo ? "" : " (inativa)"}
                              </option>
                            ))}
                          </select>
                          {erroSalas && <p role="alert">{erroSalas}</p>}
                          {salas?.depois && (
                            <Botao
                              aparencia="discreto"
                              disabled={maisSalas}
                              onClick={() => void carregarSalas()}
                            >
                              Mais salas
                            </Botao>
                          )}
                        </div>
                      )}
                    </div>
                    <p id="fuso-edicao" className="ajuda-calendario">
                      Preencha o horário do dispositivo (
                      {Intl.DateTimeFormat().resolvedOptions().timeZone}). A clínica valida em{" "}
                      {dados.fusoHorario}.
                    </p>
                    {dados.modalidade === "online" && (
                      <p>O link online atual será preservado, sem exibição.</p>
                    )}
                    {dados.admin && (
                      <details className="excecao-operacao">
                        <summary>Autorizar horário excepcional</summary>
                        <div className="campo-paciente">
                          <label htmlFor="excecao-edicao">
                            Justificativa para horário excepcional
                          </label>
                          <input
                            id="excecao-edicao"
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
                {motivoObrigatorio && (
                  <div className="campo-paciente">
                    <label htmlFor="motivo-operacao">Motivo administrativo</label>
                    <textarea
                      id="motivo-operacao"
                      required
                      minLength={10}
                      maxLength={300}
                      value={form.motivo}
                      onChange={(e) => setForm((f) => ({ ...f, motivo: e.target.value }))}
                      aria-describedby="ajuda-motivo"
                    />
                    <p id="ajuda-motivo" className="ajuda-calendario">
                      Use pelo menos dez caracteres, sem incluir conteúdo clínico.
                    </p>
                  </div>
                )}
                <div className="botoes-operacao">
                  <Botao
                    type="submit"
                    aparencia={acao.status === "cancelado" ? "perigo" : "primario"}
                    disabled={
                      acao.acao === "remarcar" && dados.modalidade === "presencial" && !salas
                    }
                  >
                    {ocupado
                      ? "Salvando…"
                      : acao.acao === "remarcar"
                        ? "Salvar remarcação"
                        : acao.acao === "corrigir"
                          ? "Salvar correção"
                          : acao.status === "cancelado"
                            ? "Confirmar cancelamento"
                            : "Salvar status"}
                  </Botao>
                  <Botao aparencia="secundario" onClick={cancelar}>
                    Descartar edição
                  </Botao>
                  <Botao
                    aparencia="discreto"
                    onClick={() => {
                      chave.current = null;
                      setDados(null);
                      setErro("");
                      setRevisao((r) => r + 1);
                    }}
                  >
                    Atualizar dados da sessão
                  </Botao>
                </div>
              </>
            )}
          </fieldset>
        </form>
      )}
    </section>
  );
}
