"use client";
import { useRef, useState, useSyncExternalStore, type FormEvent } from "react";
import Link from "next/link";
import { Botao, Selo } from "@/shared/ui/componentes";
import { FalhaRequisicao, mutacaoJson } from "@/shared/http/cliente";
import type { DetalheSerie } from "@/modules/agenda/application/serie-contexto";
import type { PreviaSucessao } from "@/modules/agenda/application/previa-sucessao";
type Salas = { itens: { id: string; nome: string }[]; depois: string | null };
const semMudancas = () => () => {};
const motivos: Record<string, string> = {
  anterior_ao_corte: "Anterior ao trecho selecionado",
  sessao_passada: "Sessão passada mantida",
  sessao_finalizada: "Resultado final mantido",
  cancelamento_individual: "Cancelamento individual mantido",
  remarcacao_individual: "Remarcação individual mantida",
  excecao_herdada: "Exceção herdada mantida",
};
const estados: Record<string, string> = {
  agendado: "Agendado",
  confirmado: "Confirmado",
  compareceu: "Compareceu",
  faltou: "Faltou",
  cancelado: "Cancelado",
  remarcado: "Remarcado",
};
export function EditarSerie({
  inicial,
  salasIniciais,
  corteInicial,
  temAbertas,
}: {
  inicial: DetalheSerie;
  salasIniciais: Salas;
  corteInicial: string;
  temAbertas: boolean;
}) {
  const pronto = useSyncExternalStore(
    semMudancas,
    () => true,
    () => false,
  );
  const [form, setForm] = useState({
    corte: corteInicial,
    inicio: corteInicial,
    intervalo: String(inicial.regra.intervaloSemanas),
    ate: inicial.regra.ate,
    duracao: "",
    sala: "",
    motivo: "",
    excecao: "",
  });
  const [salas, setSalas] = useState(salasIniciais),
    [ocupado, setOcupado] = useState(false),
    [erro, setErro] = useState(""),
    [previa, setPrevia] = useState<PreviaSucessao | null>(null),
    [confirmada, setConfirmada] = useState<string | null>(null);
  const chave = useRef<string | null>(null),
    dadosConfirmacao = useRef<unknown>(null),
    alerta = useRef<HTMLParagraphElement>(null),
    painel = useRef<HTMLElement>(null),
    sucesso = useRef<HTMLElement>(null),
    gerar = useRef<HTMLButtonElement>(null);
  const data = (s: string) =>
    new Intl.DateTimeFormat("pt-BR", {
      timeZone: inicial.fusoHorario,
      weekday: "short",
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    }).format(new Date(s));
  const hora = (s: string) =>
    new Intl.DateTimeFormat("pt-BR", {
      timeZone: inicial.fusoHorario,
      hour: "2-digit",
      minute: "2-digit",
    }).format(new Date(s));
  const dia = (s: string) =>
    new Intl.DateTimeFormat("pt-BR", {
      timeZone: inicial.fusoHorario,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(new Date(s));
  const intervalo = (inicio: string, fim: string | null) =>
    `${data(inicio)}${fim ? ` até ${hora(fim)}${dia(inicio) === dia(fim) ? "" : " (dia seguinte)"}` : ""}`;
  const posicao = (s: string) =>
    `${s.slice(8, 10)}/${s.slice(5, 7)}/${s.slice(0, 4)} às ${s.slice(11)}`;
  const agendaDaPosicao = (s: string) => `/agenda?data=${encodeURIComponent(s.slice(0, 10))}`;
  function descartar() {
    setPrevia(null);
    dadosConfirmacao.current = null;
    chave.current = null;
  }
  function falhar(e: unknown) {
    setErro(e instanceof Error ? e.message : "Não foi possível concluir. Tente novamente.");
    setTimeout(() => alerta.current?.focus(), 0);
  }
  async function gerarPrevia(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (ocupado) return;
    setOcupado(true);
    setErro("");
    descartar();
    try {
      const dados = {
        aPartirDe: form.corte,
        novaRegra: {
          primeiraData: form.inicio.slice(0, 10),
          horario: form.inicio.slice(11, 16),
          intervaloSemanas: Number(form.intervalo),
          ate: form.ate,
        },
        ...(form.sala ? { salaId: form.sala } : {}),
        ...(form.duracao ? { duracaoMin: Number(form.duracao) } : {}),
        ...(form.excecao ? { motivoExcecao: form.excecao } : {}),
      };
      const p = await mutacaoJson<PreviaSucessao>(
        `/api/agenda/series/${inicial.id}/previa-alteracao`,
        "POST",
        dados,
      );
      dadosConfirmacao.current = { dados, motivo: form.motivo };
      setPrevia(p);
      setTimeout(() => painel.current?.focus(), 0);
    } catch (e) {
      falhar(e);
    } finally {
      setOcupado(false);
    }
  }
  async function confirmar() {
    if (ocupado || !previa?.podeAlterar || !dadosConfirmacao.current) return;
    setOcupado(true);
    setErro("");
    chave.current ??= crypto.randomUUID();
    try {
      const r = await mutacaoJson<{ id: string }>(
        `/api/agenda/series/${inicial.id}/sucessora`,
        "POST",
        {
          ...(dadosConfirmacao.current as object),
          chavePedido: chave.current,
          assinaturaPrevia: previa.assinaturaPrevia,
        },
      );
      setConfirmada(r.id);
      setTimeout(() => sucesso.current?.focus(), 0);
    } catch (e) {
      if (
        e instanceof FalhaRequisicao &&
        ["PREVIA_DESATUALIZADA", "SERIE_IMPEDIDA", "SERIE_SUBSTITUIDA"].includes(e.codigo ?? "")
      )
        descartar();
      falhar(e);
    } finally {
      setOcupado(false);
    }
  }
  return (
    <div className="novo-agendamento editar-serie">
      <dl className="resumo-agendamento contexto-serie">
        <dt>Paciente</dt>
        <dd>{inicial.pacienteNome}</dd>
        <dt>Profissional</dt>
        <dd>{inicial.profissionalNome}</dd>
        <dt>Serviço</dt>
        <dd>{inicial.servicoNome}</dd>
        <dt>Fuso da clínica</dt>
        <dd>{inicial.fusoHorario}</dd>
      </dl>
      {erro && (
        <p role="alert" ref={alerta} tabIndex={-1} className="erro-agendamento">
          {erro}
        </p>
      )}
      {confirmada ? (
        <section
          className="painel-paciente"
          ref={sucesso}
          tabIndex={-1}
          aria-labelledby="serie-atualizada"
        >
          <Selo tom="sucesso">Alteração concluída</Selo>
          <h2 id="serie-atualizada">Série atualizada</h2>
          <p>
            {previa?.alterar.length} sessões foram substituídas. As posições preservadas mantêm seus
            registros e o histórico continua disponível.
          </p>
          <Link href={`/agenda/series/${confirmada}`}>Abrir série atualizada</Link>
          <Link href={agendaDaPosicao(form.corte)}>Consultar agenda nesta data</Link>
        </section>
      ) : inicial.sucessoraId ? (
        <section className="painel-paciente">
          <h2>Esta série tem uma versão mais recente</h2>
          <p>
            As alterações anteriores estão preservadas no histórico. Abra a sucessora para revisar o
            próximo trecho.
          </p>
          <Link href={`/agenda/series/${inicial.sucessoraId}`}>Abrir série sucessora</Link>
          <Link href={agendaDaPosicao(form.corte)}>Consultar agenda nesta data</Link>
        </section>
      ) : (
        <>
          <details className="painel-paciente ocorrencias-serie">
            <summary>{inicial.ocorrencias.length} posições da série</summary>
            <ol>
              {inicial.ocorrencias.map((o) => (
                <li key={o.id}>
                  <strong>{posicao(o.identidadeOriginal)}</strong>
                  <span>
                    {estados[o.status] ?? o.status}
                    {o.preservada ? " · posição preservada de uma versão anterior" : ""}
                  </span>
                </li>
              ))}
            </ol>
          </details>
          {!temAbertas ? (
            <p role="status">
              Não há sessões futuras abertas para alterar neste trecho. Os registros permanecem
              disponíveis na agenda.
            </p>
          ) : (
            <form onSubmit={gerarPrevia} onChange={descartar} aria-busy={ocupado}>
              <div className="escopo-edicao-serie">
                <h2>Alterar esta e as próximas sessões</h2>
                <p>
                  Escolha a primeira posição afetada. Esta alteração cria um novo trecho da série.
                  Para alterar apenas uma sessão, use as ações da Agenda.
                </p>
                <Link href={agendaDaPosicao(form.corte)}>Abrir esta data na Agenda</Link>
              </div>
              <fieldset className="painel-paciente" disabled={ocupado || !pronto}>
                <legend>1. Trecho da série</legend>
                <div className="campo-paciente">
                  <label htmlFor="corte-serie">Alterar a partir de *</label>
                  <select
                    id="corte-serie"
                    required
                    value={form.corte}
                    onChange={(e) =>
                      setForm((f) => ({ ...f, corte: e.target.value, inicio: e.target.value }))
                    }
                  >
                    {inicial.ocorrencias.map((o) => (
                      <option value={o.identidadeOriginal} key={o.id}>
                        {posicao(o.identidadeOriginal)} ·{" "}
                        {o.preservada ? "preservada" : (estados[o.status] ?? o.status)}
                      </option>
                    ))}
                  </select>
                  <p className="ajuda-agendamento">
                    Sessões anteriores ao corte, passadas, finalizadas e exceções individuais são
                    preservadas.
                  </p>
                </div>
              </fieldset>
              <fieldset className="painel-paciente" disabled={ocupado || !pronto}>
                <legend>2. Nova regra semanal</legend>
                <p className="ajuda-agendamento" id="fuso-serie">
                  Preencha o horário local da clínica ({inicial.fusoHorario}). Datas canceladas ou
                  remarcadas não são preenchidas. As demais sessões mantêm sua posição na sequência.
                </p>
                <div className="grade-agendamento">
                  <div className="campo-paciente">
                    <label htmlFor="inicio-serie">Primeira posição do novo trecho *</label>
                    <input
                      id="inicio-serie"
                      type="datetime-local"
                      required
                      aria-describedby="fuso-serie"
                      value={form.inicio}
                      onChange={(e) => setForm((f) => ({ ...f, inicio: e.target.value }))}
                    />
                  </div>
                  <div className="campo-paciente">
                    <label htmlFor="intervalo-serie">A cada quantas semanas? *</label>
                    <input
                      id="intervalo-serie"
                      type="number"
                      required
                      min={1}
                      max={12}
                      value={form.intervalo}
                      onChange={(e) => setForm((f) => ({ ...f, intervalo: e.target.value }))}
                    />
                  </div>
                  <div className="campo-paciente">
                    <label htmlFor="ate-serie">Não agendar após *</label>
                    <input
                      id="ate-serie"
                      type="date"
                      required
                      min={form.inicio.slice(0, 10)}
                      value={form.ate}
                      onChange={(e) => setForm((f) => ({ ...f, ate: e.target.value }))}
                    />
                    <p className="ajuda-agendamento">
                      A data deve comportar todas as posições do trecho. A prévia confirma os
                      limites.
                    </p>
                  </div>
                  <div className="campo-paciente">
                    <label htmlFor="duracao-serie">Nova duração em minutos</label>
                    <input
                      id="duracao-serie"
                      type="number"
                      min={5}
                      max={240}
                      value={form.duracao}
                      onChange={(e) => setForm((f) => ({ ...f, duracao: e.target.value }))}
                    />
                    <p className="ajuda-agendamento">Em branco, mantém a duração de cada sessão.</p>
                  </div>
                  {inicial.modalidade === "presencial" && (
                    <div className="campo-paciente">
                      <label htmlFor="sala-serie">Sala para o novo trecho</label>
                      <select
                        id="sala-serie"
                        value={form.sala}
                        onChange={(e) => setForm((f) => ({ ...f, sala: e.target.value }))}
                      >
                        <option value="">Manter a sala de cada sessão</option>
                        {salas.itens.map((s) => (
                          <option key={s.id} value={s.id}>
                            {s.nome}
                          </option>
                        ))}
                      </select>
                      {salas.depois && (
                        <Botao
                          aparencia="discreto"
                          disabled={ocupado || !pronto}
                          onClick={async () => {
                            setOcupado(true);
                            try {
                              const p = await mutacaoJson<Salas>(
                                "/api/agenda/sessoes/opcoes",
                                "POST",
                                { tipo: "sala", depois: salas.depois },
                              );
                              setSalas((s) => ({ ...p, itens: [...s.itens, ...p.itens] }));
                            } catch (e) {
                              falhar(e);
                            } finally {
                              setOcupado(false);
                            }
                          }}
                        >
                          Mais salas
                        </Botao>
                      )}
                    </div>
                  )}
                  <div className="campo-paciente">
                    <label htmlFor="motivo-serie">Justificativa administrativa *</label>
                    <textarea
                      id="motivo-serie"
                      required
                      minLength={10}
                      maxLength={300}
                      value={form.motivo}
                      onChange={(e) => setForm((f) => ({ ...f, motivo: e.target.value }))}
                    />
                    <p className="ajuda-agendamento">
                      Use pelo menos dez caracteres, sem conteúdo clínico. A justificativa será
                      registrada no histórico.
                    </p>
                  </div>
                </div>
                {inicial.admin && (
                  <details className="excecao-serie">
                    <summary>Autorizar horário excepcional</summary>
                    <div className="campo-paciente">
                      <label htmlFor="excecao-serie">
                        Justificativa para disponibilidade excepcional
                      </label>
                      <input
                        id="excecao-serie"
                        minLength={10}
                        maxLength={200}
                        value={form.excecao}
                        onChange={(e) => setForm((f) => ({ ...f, excecao: e.target.value }))}
                      />
                    </div>
                  </details>
                )}
                {inicial.modalidade === "online" && (
                  <p>O link online de cada sessão será preservado e protegido.</p>
                )}
              </fieldset>
              <div className="acoes-agendamento">
                <p>A prévia confere disponibilidade e conflitos.</p>
                <button
                  className="ui-botao ui-botao--primario"
                  ref={gerar}
                  type="submit"
                  disabled={ocupado || !pronto}
                >
                  {ocupado ? "Conferindo…" : "Gerar prévia da alteração"}
                </button>
              </div>
            </form>
          )}
          {previa && (
            <section
              className="painel-paciente previa-alteracao-serie"
              ref={painel}
              tabIndex={-1}
              aria-labelledby="titulo-previa-serie"
            >
              <h2 id="titulo-previa-serie">Prévia da alteração</h2>
              <p className="contagem-serie">
                <strong>{previa.alterar.length} sessões serão remarcadas</strong>
                <span>{previa.preservadas.length} posições serão preservadas</span>
              </p>
              <p>Horários no fuso {previa.fusoHorario}. Revise o conjunto antes de confirmar.</p>
              <ol className="lista-alteracoes-serie" tabIndex={0} aria-label="Sessões afetadas">
                {previa.alterar.map((o) => (
                  <li key={o.ocorrenciaId}>
                    <div className="comparacao-serie">
                      <div>
                        <span>Atual</span>
                        <strong>{intervalo(o.inicioAtual, o.fimAtual)}</strong>
                      </div>
                      <div>
                        <span>Novo</span>
                        <strong>{intervalo(o.novoInicio, o.novoFim)}</strong>
                        <span>
                          {inicial.modalidade === "online"
                            ? "Online · link preservado"
                            : `Sala: ${o.salaNome ?? "indisponível nesta consulta"}`}
                        </span>
                      </div>
                    </div>
                    <p className={o.impedimento ? "impedimento-serie" : undefined}>
                      {o.impedimento ? o.impedimento.mensagem : "Disponível nesta consulta"}
                    </p>
                  </li>
                ))}
              </ol>
              {previa.preservadas.length > 0 && (
                <details className="preservadas-serie" open>
                  <summary>Posições preservadas ({previa.preservadas.length})</summary>
                  <ol>
                    {previa.preservadas.map((o) => (
                      <li key={o.ocorrenciaId}>
                        <strong>{posicao(o.identidadeOriginal)}</strong>
                        <span>
                          {motivos[o.motivo] ?? o.motivo} · {estados[o.status] ?? o.status}
                        </span>
                      </li>
                    ))}
                  </ol>
                </details>
              )}
              <p>
                {previa.podeAlterar
                  ? "A confirmação grava todas as substitutas e preservações juntas. Qualquer falha reverte o lote inteiro."
                  : "Existem impedimentos. Ajuste os campos e gere outra prévia; nenhum horário foi alterado."}
              </p>
              <div className="acoes-confirmacao-serie">
                <Botao disabled={ocupado || !previa.podeAlterar} onClick={() => void confirmar()}>
                  {ocupado
                    ? "Salvando…"
                    : `Confirmar alteração de ${previa.alterar.length} sessões`}
                </Botao>
                <Botao
                  aparencia="secundario"
                  disabled={ocupado || !pronto}
                  onClick={() => {
                    descartar();
                    setTimeout(() => gerar.current?.focus(), 0);
                  }}
                >
                  Descartar prévia
                </Botao>
              </div>
            </section>
          )}
        </>
      )}
    </div>
  );
}
