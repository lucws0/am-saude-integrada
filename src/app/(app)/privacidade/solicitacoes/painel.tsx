"use client";
import { useRef, useState, type FormEvent, type ReactNode } from "react";
import { Botao } from "@/shared/ui/componentes";
import { FalhaRequisicao, mutacaoJson } from "@/shared/http/cliente";
import { categorias } from "@/modules/privacidade/domain/solicitacoes";
type Sol = {
  id: string;
  pacienteId: string;
  tipo: string;
  estado: string;
  versao: number;
  identidadeVerificada: boolean;
  criadoEm: string;
};
type Detalhe = Sol & {
  analises: {
    categoria: string;
    decisao: string;
    exportacaoAprovada: boolean;
    politicaReferencia: string;
    fundamentoReferencia: string;
  }[];
  bloqueios: { categoria: string; estado: string }[];
  historico: {
    acao: string;
    versao: number;
    criadoEm: string;
    fundamentoReferencia?: string | null;
  }[];
  exportacoes: {
    id: string;
    destinatarioUsuarioId: string;
    expiraEm: string;
    revogadoEm: string | null;
    baixadoEm: string | null;
    solicitacaoVersao: number;
  }[];
  dryRun: { bloqueios: string[] };
};
const api = "/api/privacidade/solicitacoes";
const nomes: Record<string, string> = {
  cadastro: "Identificação (nome, nascimento, documento)",
  contatos: "Telefone, e-mail e contatos",
  representacao: "Representação aprovada",
  clinico: "Registros clínicos",
  nota_privada: "Notas privadas",
  financeiro: "Financeiro",
  anexos: "Anexos",
  backups: "Cópias de segurança",
  recebida: "Recebida",
  em_analise: "Em análise",
  aguardando_parecer: "Aguardando parecer",
  pronta_para_entrega: "Cópia preparada para operador",
  entregue: "Download liberado ao operador",
  indeferida: "Indeferida",
  cancelada: "Cancelada",
};
const nome = (v: string) => nomes[v] ?? v.replaceAll("_", " ");
const dataHora = (valor: string) =>
  new Intl.DateTimeFormat("pt-BR", {
    dateStyle: "short",
    timeStyle: "short",
    timeZone: "America/Maceio",
  }).format(new Date(valor));
const proximoPasso: Record<string, string> = {
  recebida: "Iniciar análise do pedido",
  em_analise: "Conferir análises e decidir o encaminhamento",
  aguardando_parecer: "Aguardar parecer para continuar a análise",
  pronta_para_entrega: "Conferir cópias disponíveis no detalhe",
  entregue: "Conferir histórico; a entrega ao titular ocorre fora deste fluxo",
  indeferida: "Consultar fundamento e histórico",
  cancelada: "Consultar histórico do cancelamento",
};
const passo = (s: Sol) =>
  !s.identidadeVerificada && !["indeferida", "cancelada"].includes(s.estado)
    ? "Verificar identidade antes de continuar"
    : (proximoPasso[s.estado] ?? "Abrir o detalhe para conferir o próximo passo");
function Confirmacao({ children }: { children: ReactNode }) {
  return (
    <label className="pv-confirmacao">
      <input name="confirmacao" type="checkbox" required />
      {children}
    </label>
  );
}
function RefCampo({ name, label }: { name: string; label: string }) {
  return (
    <label>
      {label}
      <input name={name} required maxLength={160} autoComplete="off" />
      <small>
        Use referência opaca de evidência privada. Não inclua documento, laudo ou texto clínico.
      </small>
    </label>
  );
}
export function PainelSolicitacoes({ usuarioId }: { usuarioId: string }) {
  const [lista, setLista] = useState<Sol[] | null>(null),
    [detalhe, setDetalhe] = useState<Detalhe | null>(null),
    [ocupado, setOcupado] = useState(false),
    [erro, setErro] = useState(""),
    [aviso, setAviso] = useState("");
  const trava = useRef(false),
    pedido = useRef<Record<string, unknown> | null>(null),
    [pendente, setPendente] = useState(false);
  async function conta() {
    const r = await fetch("/api/sessao", { cache: "no-store" });
    if (!r.ok) throw new FalhaRequisicao("Entre novamente para continuar.", r.status);
    const j = await r.json();
    if (j.usuario?.id !== usuarioId)
      throw new FalhaRequisicao("A conta mudou. Recarregue a página na conta correta.", 403);
  }
  async function get<T>(params: Record<string, string>): Promise<T> {
    await conta();
    const r = await fetch(
      `${api}?${new URLSearchParams({ ...params, usuarioEsperadoId: usuarioId })}`,
      { cache: "no-store" },
    );
    const j = await r.json();
    if (!r.ok) throw new FalhaRequisicao(j.erro ?? "Consulta indisponível.", r.status);
    await conta();
    return j;
  }
  async function atualizar(id?: string) {
    const l = await get<{ itens: Sol[] }>({ tipo: "lista" });
    setLista(l.itens);
    if (id) setDetalhe(await get<Detalhe>({ tipo: "detalhe", id }));
  }
  async function executar(acao: () => Promise<void>) {
    if (trava.current) return;
    trava.current = true;
    setOcupado(true);
    setErro("");
    setAviso("");
    try {
      await conta();
      await acao();
    } catch (e) {
      if (e instanceof FalhaRequisicao) {
        if ([401, 403].includes(e.status)) {
          setLista(null);
          setDetalhe(null);
        }
        if ([400, 409, 415].includes(e.status)) {
          pedido.current = null;
          setPendente(false);
        }
        setErro(e.message);
      } else setErro("Operação indisponível. Se enviada, preserve o pedido para reenvio.");
    } finally {
      trava.current = false;
      setOcupado(false);
    }
  }
  async function gravar(d: Record<string, unknown>) {
    pedido.current ??= { ...d, usuarioEsperadoId: usuarioId, chavePedido: crypto.randomUUID() };
    setPendente(true);
    const r = await mutacaoJson<{ resultado: Sol; reutilizado: boolean }>(
      api,
      "POST",
      pedido.current,
    );
    pedido.current = null;
    setPendente(false);
    await atualizar(r.resultado.id);
    setAviso(
      "Operação registrada com histórico. A revisão não equivale a aprovação jurídica ou clínica.",
    );
  }
  function enviar(
    e: FormEvent<HTMLFormElement>,
    acao: string,
    campos: (f: FormData) => Record<string, unknown>,
  ) {
    e.preventDefault();
    const f = new FormData(e.currentTarget),
      d = { acao, ...(detalhe ? { id: detalhe.id, versao: detalhe.versao } : {}), ...campos(f) };
    void executar(() => gravar(d));
  }
  async function baixar(exportacaoId: string) {
    if (!detalhe) return;
    await conta();
    const csrf = await fetch("/api/auth/csrf", { cache: "no-store" });
    if (!csrf.ok) throw new FalhaRequisicao("Não foi possível conferir o acesso.", csrf.status);
    const { csrfToken } = await csrf.json();
    const r = await fetch(`${api}/exportacao`, {
      method: "POST",
      cache: "no-store",
      headers: { "Content-Type": "application/json", "X-CSRF-Token": csrfToken },
      body: JSON.stringify({ usuarioEsperadoId: usuarioId, id: detalhe.id, exportacaoId }),
    });
    if (!r.ok) {
      const j = await r.json();
      throw new FalhaRequisicao(j.erro ?? "Cópia indisponível.", r.status);
    }
    const b = await r.blob();
    await conta();
    const url = URL.createObjectURL(b),
      a = document.createElement("a");
    try {
      a.href = url;
      a.download = `copia-administrativa-${exportacaoId}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
    } finally {
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    }
    await atualizar(detalhe.id);
    setAviso(
      "Download liberado ao operador. Isso não confirma entrega ao titular. A cópia é de uso único; se o download falhar, gere outra após nova conferência.",
    );
  }
  const bloqueado = ocupado || pendente;
  return (
    <div className="pv-painel" aria-busy={ocupado}>
      <p>
        Acesso exclusivo de administrador. A análise clínica por autor e qualquer exclusão efetiva
        permanecem fora deste fluxo.
      </p>
      {erro && <p role="alert">{erro}</p>}
      {aviso && <p role="status">{aviso}</p>}
      {ocupado && <p role="status">Processando solicitação…</p>}
      {pendente && (
        <aside>
          <p>
            Há um pedido com resultado incerto. A edição está suspensa para preservar o mesmo
            comando.
          </p>
          <Botao disabled={ocupado} onClick={() => void executar(() => gravar(pedido.current!))}>
            Reenviar o mesmo pedido
          </Botao>
        </aside>
      )}
      <section className="pv-bloco">
        <h2>1. Registrar solicitação</h2>
        <form
          onSubmit={(e) =>
            enviar(e, "criar", (f) => ({ pacienteId: f.get("pacienteId"), tipo: f.get("tipo") }))
          }
        >
          <fieldset disabled={bloqueado}>
            <label>
              ID do paciente
              <input name="pacienteId" required autoComplete="off" />
            </label>
            <label>
              Tipo
              <select name="tipo">
                {["acesso", "exportacao", "correcao", "restricao", "anonimizacao", "exclusao"].map(
                  (t) => (
                    <option key={t} value={t}>
                      {nome(t)}
                    </option>
                  ),
                )}
              </select>
            </label>
            <Confirmacao>Conferi o paciente e o tipo do pedido.</Confirmacao>
            <Botao type="submit">Registrar pedido</Botao>
          </fieldset>
        </form>
      </section>
      <section className="pv-bloco">
        <h2>2. Solicitações recentes</h2>
        <p>
          A lista mostra somente dados de acompanhamento. O prazo de resposta não é registrado neste
          sistema; confira o prazo no processo da clínica.
        </p>
        <Botao disabled={bloqueado} onClick={() => void executar(() => atualizar(detalhe?.id))}>
          Atualizar solicitações
        </Botao>
        {lista === null ? (
          <p>Consulte os pedidos para selecionar uma solicitação.</p>
        ) : !lista.length ? (
          <p>Nenhuma solicitação registrada.</p>
        ) : (
          <ul className="pv-lista-solicitacoes">
            {lista.map((s) => (
              <li key={s.id}>
                <div>
                  <strong>{nome(s.tipo)}</strong>
                  <span className="pv-estado">{nome(s.estado)}</span>
                  <small>Recebida em {dataHora(s.criadoEm)} · horário da clínica</small>
                  <small>Prazo de resposta: não registrado</small>
                  <p>{passo(s)}</p>
                  <small>
                    Protocolo {s.id} · versão {s.versao}
                  </small>
                </div>
                <Botao
                  disabled={bloqueado}
                  onClick={() =>
                    void executar(async () =>
                      setDetalhe(await get<Detalhe>({ tipo: "detalhe", id: s.id })),
                    )
                  }
                >
                  Abrir solicitação
                </Botao>
              </li>
            ))}
          </ul>
        )}
        <p>São mostradas as últimas 50 solicitações. Histórico da selecionada: até 50 eventos.</p>
      </section>
      {detalhe && (
        <>
          <section className="pv-bloco">
            <h2>3. Identidade e análise</h2>
            <p>
              Protocolo {detalhe.id} · versão {detalhe.versao} · {nome(detalhe.estado)}. Identidade{" "}
              {detalhe.identidadeVerificada
                ? "verificada por referência"
                : "pendente de verificação"}
              .
            </p>
            <p>
              Recebida em {dataHora(detalhe.criadoEm)} (horário da clínica). Prazo de resposta não
              registrado neste sistema. Próximo passo: {passo(detalhe)}.
            </p>
            <form
              onSubmit={(e) =>
                enviar(e, "verificar", (f) => ({
                  identidadeReferencia: f.get("identidadeReferencia"),
                }))
              }
            >
              <fieldset disabled={bloqueado}>
                <legend>Verificação de identidade e representação</legend>
                <RefCampo name="identidadeReferencia" label="Referência da verificação" />
                <Confirmacao>
                  Verifiquei a identidade e os poderes do solicitante em evidência privada.
                </Confirmacao>
                <Botao type="submit">Registrar verificação</Botao>
              </fieldset>
            </form>
            <form
              onSubmit={(e) =>
                enviar(e, "analisar", (f) => ({
                  categoria: f.get("categoria"),
                  decisao: f.get("decisao"),
                  exportacaoAprovada: f.get("exportacaoAprovada") === "on",
                  politicaReferencia: f.get("politicaReferencia"),
                  fundamentoReferencia: f.get("fundamentoReferencia"),
                }))
              }
            >
              <fieldset disabled={bloqueado}>
                <legend>Análise por categoria</legend>
                <label>
                  Categoria
                  <select name="categoria">
                    {categorias.map((c) => (
                      <option key={c} value={c}>
                        {nome(c)}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Retenção
                  <select name="decisao">
                    <option value="pendente">Pendente</option>
                    <option value="conservar">Conservar</option>
                    <option value="elegivel">Elegível na análise (não executa exclusão)</option>
                    <option value="nao_aplicavel">Não aplicável</option>
                  </select>
                </label>
                <RefCampo name="politicaReferencia" label="Referência da política aprovada" />
                <RefCampo name="fundamentoReferencia" label="Referência do parecer/fundamento" />
                <label className="pv-confirmacao">
                  <input type="checkbox" name="exportacaoAprovada" />
                  Aprovar categoria administrativa para cópia parcial (cadastro, contatos ou
                  representação).
                </label>
                <Confirmacao>
                  Conferi as referências e o escopo. Não estou autorizando acesso a conteúdo
                  clínico.
                </Confirmacao>
                <Botao type="submit">Registrar análise</Botao>
              </fieldset>
            </form>
            <ul>
              {detalhe.analises.map((a) => (
                <li key={a.categoria}>
                  <span>
                    {nome(a.categoria)}: {nome(a.decisao)} · cópia administrativa{" "}
                    {a.exportacaoAprovada ? "aprovada" : "não aprovada"}
                    <small>
                      Política {a.politicaReferencia} · Fundamento {a.fundamentoReferencia}
                    </small>
                  </span>
                </li>
              ))}
            </ul>
          </section>
          <section className="pv-bloco">
            <h2>4. Bloqueio legal e encaminhamento</h2>
            <form
              onSubmit={(e) =>
                enviar(e, "bloquear", (f) => ({
                  categoria: f.get("categoria"),
                  estado: f.get("estado"),
                  fundamentoReferencia: f.get("fundamentoReferencia"),
                }))
              }
            >
              <fieldset disabled={bloqueado}>
                <legend>Bloqueio de descarte</legend>
                <label>
                  Categoria
                  <select name="categoria">
                    <option value="todas">Todas</option>
                    {categorias.map((c) => (
                      <option key={c} value={c}>
                        {nome(c)}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Decisão
                  <select name="estado">
                    <option value="ativo">Registrar bloqueio</option>
                    <option value="revogado">Revogar bloqueio por referência formal</option>
                  </select>
                </label>
                <RefCampo name="fundamentoReferencia" label="Referência da decisão formal" />
                <Confirmacao>Conferi o fundamento do bloqueio ou da revogação.</Confirmacao>
                <Botao type="submit">Registrar bloqueio / revogação</Botao>
              </fieldset>
            </form>
            <ul>
              {detalhe.bloqueios.map((b) => (
                <li key={b.categoria}>
                  {nome(b.categoria)}: {nome(b.estado)}
                </li>
              ))}
            </ul>
            <form
              onSubmit={(e) =>
                enviar(e, "estado", (f) => ({
                  estado: f.get("estado"),
                  fundamentoReferencia: f.get("fundamentoReferencia"),
                }))
              }
            >
              <fieldset disabled={bloqueado}>
                <legend>Encaminhamento do pedido</legend>
                <label>
                  Estado
                  <select name="estado">
                    <option value="aguardando_parecer">Aguardar parecer</option>
                    <option value="indeferida">Indeferir fundamentadamente</option>
                    <option value="cancelada">Cancelar pedido</option>
                  </select>
                </label>
                <RefCampo name="fundamentoReferencia" label="Referência do fundamento" />
                <Confirmacao>Conferi a decisão e sua referência.</Confirmacao>
                <Botao type="submit">Registrar encaminhamento</Botao>
              </fieldset>
            </form>
            <Botao
              disabled={bloqueado}
              onClick={() =>
                void executar(() =>
                  gravar({ acao: "dry_run", id: detalhe.id, versao: detalhe.versao }),
                )
              }
            >
              Conferir dry-run sem excluir dados
            </Botao>
            <p>
              Nenhuma exclusão é executada. Retenção não aprovada, bloqueios legais e trilhas
              imutáveis impedem o descarte.
            </p>
            <ul>
              {detalhe.dryRun.bloqueios.map((b) => (
                <li key={b}>{nome(b)}</li>
              ))}
            </ul>
          </section>
          <section className="pv-bloco">
            <h2>5. Preparar cópia administrativa para entrega mediada</h2>
            <p>
              Cópia parcial para o operador autenticado. Não é exportação clínica, nota privada,
              confirmação de entrega ao titular ou execução de exclusão. O prazo depende de
              configuração explícita do ambiente.
            </p>
            <form
              onSubmit={(e) =>
                enviar(e, "exportar", (f) => ({ categorias: f.getAll("categorias") }))
              }
            >
              <fieldset disabled={bloqueado}>
                <legend>Categorias previamente aprovadas</legend>
                {["cadastro", "contatos", "representacao"].map((c) => (
                  <label className="pv-confirmacao" key={c}>
                    <input name="categorias" type="checkbox" value={c} />
                    {nome(c)}
                  </label>
                ))}
                <Confirmacao>
                  Conferi as aprovações por categoria e prepararei a entrega por canal privado
                  apropriado.
                </Confirmacao>
                <Botao type="submit">Gerar cópia cifrada e expirável</Botao>
              </fieldset>
            </form>
            <ul>
              {detalhe.exportacoes.map((e) => (
                <li key={e.id}>
                  <div>
                    <p>Cópia {e.id}</p>
                    <p>
                      Disponível até {dataHora(e.expiraEm)} (horário da clínica) ·{" "}
                      {e.revogadoEm
                        ? "revogada"
                        : e.baixadoEm
                          ? "download já liberado"
                          : e.solicitacaoVersao !== detalhe.versao
                            ? "versão superada"
                            : "conferir disponibilidade ao baixar"}
                    </p>
                    <div className="pv-acoes">
                      <Botao
                        disabled={
                          bloqueado ||
                          e.destinatarioUsuarioId !== usuarioId ||
                          !!e.revogadoEm ||
                          !!e.baixadoEm ||
                          e.solicitacaoVersao !== detalhe.versao
                        }
                        onClick={() => void executar(() => baixar(e.id))}
                      >
                        Baixar uma vez para operador
                      </Botao>
                      <Botao
                        disabled={bloqueado || !!e.revogadoEm}
                        onClick={() =>
                          void executar(() =>
                            gravar({
                              acao: "revogar_exportacao",
                              id: detalhe.id,
                              versao: detalhe.versao,
                              exportacaoId: e.id,
                            }),
                          )
                        }
                      >
                        Revogar cópia
                      </Botao>
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          </section>
          <section className="pv-bloco">
            <h2>Histórico administrativo</h2>
            <ol>
              {detalhe.historico.map((h, i) => (
                <li key={i}>
                  {nome(h.acao)} · versão {h.versao} · {dataHora(h.criadoEm)}
                  {h.fundamentoReferencia && <small>Fundamento: {h.fundamentoReferencia}</small>}
                </li>
              ))}
            </ol>
          </section>
        </>
      )}
    </div>
  );
}
