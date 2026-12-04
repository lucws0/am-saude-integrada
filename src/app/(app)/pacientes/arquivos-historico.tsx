"use client";
import { useEffect, useState, type FormEvent } from "react";
import type {
  HistoricoPaciente,
  ListaAnexosPaciente,
} from "@/modules/pacientes/application/arquivos-historico";
import {
  CLASSIFICACOES_ANEXO,
  type ClassificacaoAnexo,
} from "@/modules/pacientes/domain/arquivos-historico";
import { Botao, Selo } from "@/shared/ui/componentes";
const estados: Record<string, string> = {
  recebendo: "Recebimento pendente",
  quarentena: "Em quarentena",
  varrendo: "Em verificação",
  disponivel: "Disponível",
  rejeitado: "Rejeitado",
  erro: "Verificação indisponível",
};
const fontes: Record<string, string> = {
  cadastro: "Cadastro",
  agenda: "Agenda",
  financeiro: "Financeiro",
};
type FonteHistorico = HistoricoPaciente["fontes"][number];
type FiltrosHistorico = { busca: string; fonte: FonteHistorico | "" };
const dataHora = (v: string, fuso: string) =>
  new Intl.DateTimeFormat("pt-BR", {
    dateStyle: "short",
    timeStyle: "short",
    timeZone: fuso,
  }).format(new Date(v));
async function consultar<T>(url: string, signal?: AbortSignal): Promise<T> {
  const r = await fetch(url, { cache: "no-store", signal });
  const d = await r.json();
  if (!r.ok) throw new Error(d.erro ?? "Não foi possível carregar os dados.");
  return d as T;
}
export function ArquivosHistorico({
  pacienteId,
  modo,
}: {
  pacienteId: string;
  modo: "anexos" | "historico" | "financeiro";
}) {
  const [anexos, setAnexos] = useState<ListaAnexosPaciente | null>(null);
  const [historico, setHistorico] = useState<HistoricoPaciente | null>(null);
  const [erroAnexos, setErroAnexos] = useState(""),
    [erroHistorico, setErroHistorico] = useState("");
  const [buscandoAnexos, setBuscandoAnexos] = useState(false),
    [buscandoHistorico, setBuscandoHistorico] = useState(false);
  const [classificacao, setClassificacao] = useState<ClassificacaoAnexo | "">("");
  const [paginaAnexos, setPaginaAnexos] = useState(false),
    [paginaHistorico, setPaginaHistorico] = useState(false);
  const [buscaHistorico, setBuscaHistorico] = useState("");
  const [fonteHistorico, setFonteHistorico] = useState<FonteHistorico | "">("");
  const [filtrosAplicados, setFiltrosAplicados] = useState<FiltrosHistorico>({
    busca: "",
    fonte: modo === "financeiro" ? "financeiro" : "",
  });
  const [baixando, setBaixando] = useState<string | null>(null),
    [mensagem, setMensagem] = useState("");
  const base = `/api/pacientes/${pacienteId}`;
  useEffect(() => {
    const controller = new AbortController();
    if (modo === "anexos")
      consultar<ListaAnexosPaciente>(`${base}/anexos`, controller.signal)
        .then(setAnexos)
        .catch((e) => {
          if (!controller.signal.aborted)
            setErroAnexos(e instanceof Error ? e.message : "Não foi possível abrir os anexos.");
        });
    if (modo !== "anexos")
      consultar<HistoricoPaciente>(
        `${base}/historico${modo === "financeiro" ? "?fonte=financeiro" : ""}`,
        controller.signal,
      )
        .then(setHistorico)
        .catch((e) => {
          if (!controller.signal.aborted)
            setErroHistorico(
              e instanceof Error ? e.message : "Não foi possível abrir o histórico.",
            );
        });
    return () => controller.abort();
  }, [base, modo]);
  async function carregarAnexos(filtro = classificacao, depois?: string) {
    setBuscandoAnexos(true);
    setErroAnexos("");
    setMensagem("");
    const params = new URLSearchParams();
    if (filtro) params.set("classificacao", filtro);
    if (depois) params.set("depois", depois);
    try {
      setAnexos(await consultar<ListaAnexosPaciente>(`${base}/anexos?${params}`));
      setClassificacao(filtro);
      setPaginaAnexos(Boolean(depois));
    } catch (e) {
      setAnexos(null);
      setErroAnexos(e instanceof Error ? e.message : "Não foi possível carregar os anexos.");
    } finally {
      setBuscandoAnexos(false);
    }
  }
  async function carregarHistorico(
    cursor?: NonNullable<HistoricoPaciente["depois"]>,
    filtros = filtrosAplicados,
  ) {
    setBuscandoHistorico(true);
    setErroHistorico("");
    try {
      const params = new URLSearchParams(cursor ?? {});
      if (filtros.busca) params.set("busca", filtros.busca);
      const fonte = modo === "financeiro" ? "financeiro" : filtros.fonte;
      if (fonte) params.set("fonte", fonte);
      setHistorico(await consultar<HistoricoPaciente>(`${base}/historico?${params}`));
      setPaginaHistorico(Boolean(cursor));
      setFiltrosAplicados({ busca: filtros.busca, fonte });
    } catch (e) {
      setHistorico(null);
      setFiltrosAplicados({
        busca: filtros.busca,
        fonte: modo === "financeiro" ? "financeiro" : filtros.fonte,
      });
      setErroHistorico(e instanceof Error ? e.message : "Não foi possível carregar o histórico.");
    } finally {
      setBuscandoHistorico(false);
    }
  }
  function buscarHistorico(evento: FormEvent<HTMLFormElement>) {
    evento.preventDefault();
    void carregarHistorico(undefined, { busca: buscaHistorico.trim(), fonte: fonteHistorico });
  }
  async function baixar(a: NonNullable<ListaAnexosPaciente>["itens"][number]) {
    setBaixando(a.id);
    setErroAnexos("");
    setMensagem("");
    try {
      const r = await fetch(`${base}/anexos/${a.id}`, { cache: "no-store" });
      if (!r.ok) {
        const d = await r.json();
        throw new Error(d.erro ?? "Download não autorizado ou indisponível.");
      }
      const blob = await r.blob();
      const url = URL.createObjectURL(blob),
        link = document.createElement("a");
      link.href = url;
      link.download = a.nome;
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      setMensagem("Download autorizado e auditado. Confira os arquivos baixados do navegador.");
    } catch (e) {
      setAnexos(null);
      setErroAnexos(e instanceof Error ? e.message : "Não foi possível baixar o anexo.");
    } finally {
      setBaixando(null);
    }
  }
  return (
    <>
      {modo === "anexos" && (
        <section
          className="apoio-paciente"
          aria-labelledby="arquivos-titulo"
          aria-busy={buscandoAnexos}
        >
          <div className="titulo-apoio titulo-arquivos">
            <h3 id="arquivos-titulo">Anexos do paciente</h3>
            <Botao
              aparencia="discreto"
              disabled={buscandoAnexos || Boolean(baixando)}
              onClick={() => carregarAnexos()}
            >
              Atualizar anexos
            </Botao>
          </div>
          <p className="vazio-apoio">
            A lista mostra somente documentos que seu perfil pode consultar. Cada leitura e download
            de anexo clínico é auditado.
          </p>
          {erroAnexos && (
            <p className="aviso-apoio" role="alert">
              {erroAnexos}
            </p>
          )}
          {mensagem && (
            <p className="retorno-arquivos" role="status">
              {mensagem}
            </p>
          )}
          {!anexos && !erroAnexos && <p role="status">Carregando anexos…</p>}
          {anexos && (
            <>
              {anexos.classificacoes.length > 0 && (
                <div className="campo-paciente filtro-arquivos">
                  <label htmlFor="arquivos-classificacao">Classificação do anexo</label>
                  <select
                    id="arquivos-classificacao"
                    value={classificacao}
                    disabled={buscandoAnexos || Boolean(baixando)}
                    onChange={(e) => carregarAnexos(e.target.value as ClassificacaoAnexo | "")}
                  >
                    <option value="">Todas as classificações permitidas</option>
                    {anexos.classificacoes.map((c) => (
                      <option key={c} value={c}>
                        {CLASSIFICACOES_ANEXO[c]}
                      </option>
                    ))}
                  </select>
                </div>
              )}
              {!anexos.itens.length && (
                <div className="vazio-arquivos">
                  <p>Nenhum anexo disponível para consulta nesta página.</p>
                  <p>
                    {anexos.classificacoes.length
                      ? "Documentos enviados pelo prontuário aparecerão aqui conforme sua classificação. Arquivos em quarentena não podem ser baixados."
                      : "O acesso ao cadastro não concede acesso aos arquivos clínicos. A ausência de itens não informa se existem documentos restritos."}
                  </p>
                </div>
              )}
              <ul className="lista-apoio">
                {anexos.itens.map((a) => (
                  <li key={a.id}>
                    <strong>
                      Documento{" "}
                      {a.mime === "application/pdf"
                        ? "PDF"
                        : a.mime === "image/png"
                          ? "PNG"
                          : "JPEG"}
                    </strong>
                    <span>Referência: {a.id.slice(0, 13)}</span>
                    <span>{CLASSIFICACOES_ANEXO[a.classificacao]}</span>
                    <span>
                      {a.mime === "application/pdf"
                        ? "PDF"
                        : a.mime === "image/png"
                          ? "PNG"
                          : "JPEG"}{" "}
                      · {Math.ceil(a.tamanho / 1024)} KB ·{" "}
                      {dataHora(a.criadoEm, anexos.fusoHorario)}
                    </span>
                    <Selo tom={a.estado === "disponivel" ? "sucesso" : "aviso"}>
                      {estados[a.estado] ?? "Indisponível"}
                    </Selo>
                    {a.estado !== "disponivel" && (
                      <p className="orientacao-anexo" id={`estado-anexo-${a.id}`}>
                        {["recebendo", "quarentena", "varrendo"].includes(a.estado)
                          ? "Aguarde a verificação de segurança. Use Atualizar anexos para consultar novamente."
                          : "Arquivo indisponível. Solicite à equipe responsável pelo prontuário a revisão do envio."}
                      </p>
                    )}
                    <Botao
                      aria-label={`Baixar anexo ${a.id.slice(0, 13)}`}
                      aria-describedby={
                        a.estado !== "disponivel" ? `estado-anexo-${a.id}` : undefined
                      }
                      aparencia="secundario"
                      disabled={a.estado !== "disponivel" || Boolean(baixando) || buscandoAnexos}
                      onClick={() => baixar(a)}
                    >
                      {baixando === a.id ? "Baixando…" : "Baixar anexo"}
                    </Botao>
                  </li>
                ))}
              </ul>
              <div className="acoes-paciente">
                {paginaAnexos && (
                  <Botao
                    aparencia="discreto"
                    disabled={buscandoAnexos || Boolean(baixando)}
                    onClick={() => carregarAnexos()}
                  >
                    Anexos mais recentes
                  </Botao>
                )}
                {anexos.depois && (
                  <Botao
                    aparencia="secundario"
                    disabled={buscandoAnexos || Boolean(baixando)}
                    onClick={() => carregarAnexos(classificacao, anexos.depois!)}
                  >
                    Anexos mais antigos
                  </Botao>
                )}
              </div>
            </>
          )}
        </section>
      )}
      {modo !== "anexos" && (
        <section
          className="apoio-paciente"
          aria-labelledby="historico-paciente-titulo"
          aria-busy={buscandoHistorico}
        >
          <div className="titulo-apoio titulo-arquivos">
            <h3 id="historico-paciente-titulo">
              {modo === "financeiro" ? "Eventos financeiros" : "Histórico administrativo"}
            </h3>
            <Botao
              aparencia="discreto"
              disabled={buscandoHistorico}
              onClick={() => carregarHistorico()}
            >
              Atualizar histórico
            </Botao>
          </div>
          <p className="vazio-apoio">
            {modo === "financeiro"
              ? "Eventos financeiros autorizados, do mais recente para o mais antigo. Esta lista não substitui as cobranças e recibos do módulo financeiro."
              : "Eventos do cadastro e dos módulos disponíveis, do mais recente para o mais antigo. Este histórico não contém anotações de prontuário."}
          </p>
          {erroHistorico && (
            <p className="aviso-apoio" role="alert">
              {erroHistorico}
              {modo !== "financeiro" && " Os indicadores da agenda estão indisponíveis."}
            </p>
          )}
          {!historico && !erroHistorico && <p role="status">Carregando histórico…</p>}
          {historico && (
            <>
              {modo !== "financeiro" && (
                <section
                  className="resumo-sessoes-paciente"
                  aria-labelledby="indicadores-paciente-titulo"
                >
                  <h4 id="indicadores-paciente-titulo">Indicadores da agenda</h4>
                  <div className="contagens-sessoes">
                    <div>
                      <strong>{historico.resumoSessoes.comparecimentos}</strong>
                      <span>Comparecimentos</span>
                    </div>
                    <div>
                      <strong>{historico.resumoSessoes.faltas}</strong>
                      <span>Faltas</span>
                    </div>
                    <div>
                      <strong>{historico.resumoSessoes.abertas}</strong>
                      <span>Sessões abertas</span>
                    </div>
                  </div>
                  <p>
                    Fonte: agenda autorizada deste paciente. Contagem pelo estado atual das sessões,
                    independente da busca de eventos: compareceu, faltou e agendado ou confirmado.
                  </p>
                </section>
              )}
              <form className="busca-historico-paciente" role="search" onSubmit={buscarHistorico}>
                <div>
                  <label htmlFor="historico-busca">Buscar por título ou origem</label>
                  <input
                    id="historico-busca"
                    type="search"
                    maxLength={80}
                    value={buscaHistorico}
                    disabled={buscandoHistorico}
                    onChange={(evento) => setBuscaHistorico(evento.target.value)}
                    placeholder="Ex.: falta registrada"
                  />
                </div>
                {modo !== "financeiro" && historico.fontes.length > 1 && (
                  <div>
                    <label htmlFor="historico-fonte">Origem</label>
                    <select
                      id="historico-fonte"
                      value={fonteHistorico}
                      disabled={buscandoHistorico}
                      onChange={(evento) =>
                        setFonteHistorico(evento.target.value as FonteHistorico | "")
                      }
                    >
                      <option value="">Todas as origens permitidas</option>
                      {historico.fontes.map((fonte) => (
                        <option key={fonte} value={fonte}>
                          {fontes[fonte]}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
                <Botao type="submit" aparencia="secundario" disabled={buscandoHistorico}>
                  Buscar eventos
                </Botao>
              </form>
              {(filtrosAplicados.busca || filtrosAplicados.fonte) && (
                <p className="resultado-busca-historico" role="status">
                  {historico.itens.length}{" "}
                  {historico.itens.length === 1 ? "evento nesta página" : "eventos nesta página"}
                  {filtrosAplicados.busca ? ` para “${filtrosAplicados.busca}”` : ""}.
                </p>
              )}
              {!historico.itens.some((e) => modo !== "financeiro" || e.origem === "financeiro") && (
                <div className="vazio-arquivos">
                  <p>
                    {modo === "financeiro"
                      ? "Nenhum evento financeiro nesta página do histórico."
                      : filtrosAplicados.busca || filtrosAplicados.fonte
                        ? "Nenhum evento corresponde à busca nesta página."
                        : "Nenhum evento administrativo nesta página."}
                  </p>
                  <p>
                    {modo === "financeiro"
                      ? historico.depois
                        ? "Use Eventos mais antigos para continuar a busca, ou abra o módulo de cobranças."
                        : "Abra o módulo de cobranças para consultar os lançamentos atuais."
                      : filtrosAplicados.busca || filtrosAplicados.fonte
                        ? "Ajuste os filtros ou limpe a busca para ver outros eventos permitidos."
                        : "As alterações do cadastro, da agenda e do financeiro aparecem conforme seu perfil."}
                  </p>
                </div>
              )}
              <ol className="linha-historico">
                {historico.itens
                  .filter((e) => modo !== "financeiro" || e.origem === "financeiro")
                  .map((e) => (
                    <li key={`${e.origem}-${e.id}`}>
                      <time dateTime={e.ocorridoEm}>
                        {dataHora(e.ocorridoEm, historico.fusoHorario)}
                      </time>
                      <strong>{e.titulo}</strong>
                      <span>{fontes[e.origem]}</span>
                      {e.sessao && (
                        <details className="sessao-historico-paciente">
                          <summary>
                            {e.sessao.original
                              ? "Sessão substituta"
                              : e.sessao.substituta
                                ? "Original remarcada"
                                : "Dados da sessão"}{" "}
                            · {dataHora(e.sessao.inicio, historico.fusoHorario)}
                          </summary>
                          <span>
                            Sessão de {dataHora(e.sessao.inicio, historico.fusoHorario)} até{" "}
                            {new Date(e.sessao.inicio).toLocaleDateString("pt-BR", {
                              timeZone: historico.fusoHorario,
                            }) ===
                            new Date(e.sessao.fim).toLocaleDateString("pt-BR", {
                              timeZone: historico.fusoHorario,
                            })
                              ? new Date(e.sessao.fim).toLocaleTimeString("pt-BR", {
                                  timeZone: historico.fusoHorario,
                                  hour: "2-digit",
                                  minute: "2-digit",
                                })
                              : dataHora(e.sessao.fim, historico.fusoHorario)}
                          </span>
                          <span>
                            Estado atual:{" "}
                            {(
                              {
                                agendado: "Agendado",
                                confirmado: "Confirmado",
                                compareceu: "Compareceu",
                                faltou: "Faltou",
                                cancelado: "Cancelado",
                                remarcado: "Remarcado",
                              } as Record<string, string>
                            )[e.sessao.status] ?? e.sessao.status}
                          </span>
                          {e.sessao.original && (
                            <span>
                              Substitui a sessão de{" "}
                              {dataHora(e.sessao.original.inicio, historico.fusoHorario)}
                            </span>
                          )}
                          {e.sessao.substituta && (
                            <span>
                              Substituída pela sessão de{" "}
                              {dataHora(e.sessao.substituta.inicio, historico.fusoHorario)}
                            </span>
                          )}
                        </details>
                      )}
                    </li>
                  ))}
              </ol>
              <div className="acoes-paciente">
                {paginaHistorico && (
                  <Botao
                    aparencia="discreto"
                    disabled={buscandoHistorico}
                    onClick={() => carregarHistorico()}
                  >
                    Eventos mais recentes
                  </Botao>
                )}
                {historico.depois && (
                  <Botao
                    aparencia="secundario"
                    disabled={buscandoHistorico}
                    onClick={() => carregarHistorico(historico.depois!)}
                  >
                    Eventos mais antigos
                  </Botao>
                )}
              </div>
            </>
          )}
        </section>
      )}
    </>
  );
}
