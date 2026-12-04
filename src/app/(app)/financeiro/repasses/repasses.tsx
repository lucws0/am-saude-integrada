"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { Botao, EstadoTela } from "@/shared/ui/componentes";
import { useNotificacoes } from "@/shared/ui/notificacoes/Notificacoes";
import { FalhaRequisicao, mutacaoJson } from "@/shared/http/cliente";
import { ValoresRepasse, HistoricoRepasse } from "./valores";
import {
  chavePedido,
  moeda,
  dataCivil,
  restricoes,
  type Lista,
  type Dados,
  type Conferencia,
  type Historico,
  type Pedido,
} from "./contratos";
const api = "/api/financeiro/repasses/apuracoes";
async function get<T>(url: string, parametros: Record<string, string>): Promise<T> {
  const r = await fetch(`${url}?${new URLSearchParams(parametros)}`, { cache: "no-store" });
  let j;
  try {
    j = await r.json();
  } catch {
    throw new FalhaRequisicao("Consulta temporariamente indisponível. Tente novamente.", r.status);
  }
  if (!r.ok)
    throw new FalhaRequisicao(j.erro ?? "Não foi possível consultar os dados.", r.status, j.codigo);
  return j;
}
export function PainelRepasses({ usuarioId, fuso }: { usuarioId: string; fuso: string }) {
  const { notificar } = useNotificacoes();
  const [lista, setLista] = useState<Lista | null>(null),
    [dados, setDados] = useState<Dados | null>(null),
    [selecionada, setSelecionada] = useState<string | null>(null),
    [revisao, setRevisao] = useState<Pedido | null>(null),
    [confirmado, setConfirmado] = useState(false),
    [pendente, setPendente] = useState(false),
    [ocupado, setOcupado] = useState(true),
    [negado, setNegado] = useState(false),
    [erro, setErro] = useState(""),
    [mensagem, setMensagem] = useState("");
  const trava = useRef(true),
    vivo = useRef(true),
    pedido = useRef<Pedido | null>(null),
    enviado = useRef(false),
    focoDepois = useRef<string | null>(null),
    alerta = useRef<HTMLParagraphElement>(null),
    tituloRevisao = useRef<HTMLHeadingElement>(null);
  const conta = useCallback(async () => {
    const r = await fetch("/api/sessao", { cache: "no-store" });
    if (!r.ok)
      throw new FalhaRequisicao(
        r.status === 401
          ? "Entre novamente com a conta original para continuar."
          : "Não foi possível conferir a conta. Tente novamente.",
        r.status,
      );
    const j = await r.json();
    if (j.usuario?.id !== usuarioId)
      throw new FalhaRequisicao("A conta mudou. Retorne à conta original para continuar.", 403);
  }, [usuarioId]);
  const carregarLista = useCallback(async () => {
    await conta();
    const l = await get<Lista>("/api/financeiro/cobrancas", { tipo: "lista" });
    await conta();
    if (vivo.current) {
      setLista(l);
      setNegado(false);
    }
    return l;
  }, [conta]);
  const carregarSelecao = useCallback(
    async (id: string) => {
      await conta();
      const [detalhe, conferencia, historico] = await Promise.all([
        get<Dados["detalhe"]>("/api/financeiro/cobrancas", { tipo: "detalhe", id }),
        get<Conferencia>(api, { tipo: "conferencia", cobrancaId: id }),
        get<Historico>(api, { tipo: "historico", cobrancaId: id }),
      ]);
      await conta();
      const d = { detalhe, conferencia, historico };
      if (vivo.current) {
        setDados(d);
        setSelecionada(id);
        setNegado(false);
      }
      return d;
    },
    [conta],
  );
  const tratar = useCallback((e: unknown) => {
    if (!vivo.current) return;
    focoDepois.current = null;
    if (e instanceof FalhaRequisicao && [401, 403].includes(e.status)) {
      setNegado(true);
      setMensagem("");
      setLista(null);
      setDados(null);
      setRevisao(null);
      setConfirmado(false);
      if (!enviado.current) {
        pedido.current = null;
        setPendente(false);
        setSelecionada(null);
      }
    }
    setErro(
      e instanceof FalhaRequisicao ? e.message : "Não foi possível concluir. Tente novamente.",
    );
  }, []);
  async function executar(acao: () => Promise<void>) {
    if (trava.current) return;
    trava.current = true;
    setOcupado(true);
    setErro("");
    try {
      await acao();
    } catch (e) {
      tratar(e);
    } finally {
      trava.current = false;
      if (vivo.current) setOcupado(false);
    }
  }
  useEffect(() => {
    vivo.current = true;
    trava.current = true;
    void (async () => {
      try {
        await carregarLista();
      } catch (e) {
        tratar(e);
      } finally {
        trava.current = false;
        if (vivo.current) setOcupado(false);
      }
    })();
    return () => {
      vivo.current = false;
    };
  }, [carregarLista, tratar]);
  useEffect(() => {
    if (revisao) tituloRevisao.current?.focus();
  }, [revisao]);
  useEffect(() => {
    if (erro) alerta.current?.focus();
  }, [erro]);
  useEffect(() => {
    if (!ocupado && focoDepois.current) {
      document.getElementById(focoDepois.current)?.focus();
      focoDepois.current = null;
    }
  }, [ocupado, dados, lista, revisao]);
  useEffect(() => {
    const verificar = () => {
      if (document.visibilityState !== "visible" || trava.current) return;
      void executar(async () => {
        await conta();
        await get<Lista>("/api/financeiro/cobrancas", { tipo: "lista" });
      });
    };
    const guardar = (e: BeforeUnloadEvent) => {
      if (pedido.current) {
        e.preventDefault();
        e.returnValue = "";
      }
    };
    const navegar = (e: MouseEvent) => {
      const a = (e.target as Element)?.closest("a[href]");
      if (pedido.current && a && !a.getAttribute("href")?.startsWith("#")) {
        e.preventDefault();
        e.stopPropagation();
        setErro(
          enviado.current
            ? "Há uma solicitação sem resultado confirmado. Reenvie a mesma solicitação antes de sair."
            : "Conclua ou cancele a revisão antes de sair.",
        );
      }
    };
    window.addEventListener("focus", verificar);
    document.addEventListener("visibilitychange", verificar);
    window.addEventListener("beforeunload", guardar);
    document.addEventListener("click", navegar, true);
    return () => {
      window.removeEventListener("focus", verificar);
      document.removeEventListener("visibilitychange", verificar);
      window.removeEventListener("beforeunload", guardar);
      document.removeEventListener("click", navegar, true);
    };
  });
  async function escolher(id: string) {
    await executar(async () => {
      setMensagem("");
      setSelecionada(id);
      setDados(null);
      await carregarSelecao(id);
      focoDepois.current = "conferencia-repasses";
    });
  }
  async function revisar() {
    if (!dados) return;
    await executar(async () => {
      const atual = await carregarSelecao(dados.detalhe.id),
        c = atual.conferencia;
      if (
        c.assinaturaConferencia !== dados.conferencia.assinaturaConferencia ||
        c.ultima?.id !== dados.conferencia.ultima?.id
      ) {
        setMensagem("A posição mudou. Confira os valores atualizados e revise novamente.");
        focoDepois.current = "conferencia-repasses";
        return;
      }
      if (!c.podeRegistrar || !c.assinaturaConferencia) {
        setMensagem("Confira as restrições ou a posição já registrada.");
        return;
      }
      const p: Pedido = {
        dados: atual,
        corpo: Object.freeze({
          acao: "registrar",
          usuarioEsperadoId: usuarioId,
          chavePedido: chavePedido(),
          cobrancaId: atual.detalhe.id,
          anteriorId: c.ultima?.id ?? null,
          assinaturaConferida: c.assinaturaConferencia,
          confirmarApuracao: true,
        }),
      };
      pedido.current = p;
      setRevisao(p);
      setConfirmado(false);
      setMensagem("");
    });
  }
  async function enviar() {
    const p = pedido.current;
    if (!p || (!confirmado && !enviado.current)) return;
    await executar(async () => {
      await conta();
      enviado.current = true;
      setPendente(true);
      let r: { versao: number };
      try {
        r = await mutacaoJson<{ versao: number }>(api, "POST", p.corpo);
      } catch (e) {
        if (e instanceof FalhaRequisicao && [400, 409, 413, 415].includes(e.status)) {
          enviado.current = false;
          pedido.current = null;
          setPendente(false);
          setRevisao(null);
          setDados(null);
          setMensagem("Registro recusado. Atualize a conferência antes de revisar novamente.");
        }
        throw e;
      }
      enviado.current = false;
      pedido.current = null;
      setPendente(false);
      setRevisao(null);
      setConfirmado(false);
      setMensagem(`Apuração ${r.versao} da cobrança ${p.corpo.cobrancaId.slice(0, 8)} registrada.`);
      await carregarSelecao(p.corpo.cobrancaId);
      focoDepois.current = "conferencia-repasses";
    });
  }
  async function restaurar() {
    await executar(async () => {
      await carregarLista();
      const p = pedido.current;
      if (p) {
        setRevisao(p);
        await carregarSelecao(p.corpo.cobrancaId);
      }
      notificar("Acesso à conta original restaurado.");
    });
  }
  return (
    <div className="painel-repasses" aria-busy={ocupado}>
      <p role="status" className="rp-status">
        {ocupado ? "Consultando e validando os dados…" : mensagem}
      </p>
      {erro && (
        <p className="rp-erro" role="alert" ref={alerta} tabIndex={-1}>
          {erro}
        </p>
      )}
      {negado ? (
        <EstadoTela
          tipo="negado"
          titulo="Acesso à conta original necessário"
          descricao={
            <>
              Os dados financeiros foram ocultados. Entre com a conta original em outra aba e
              restaure o acesso aqui.
              {pendente && (
                <span className="ui-estado-nota">
                  A solicitação anterior está preservada para reenvio pela conta original.
                </span>
              )}
            </>
          }
          acao={
            <Botao disabled={ocupado} onClick={() => void restaurar()}>
              Restaurar acesso
            </Botao>
          }
        />
      ) : (
        <>
          {revisao ? (
            <section className="rp-revisao" aria-labelledby="revisao-repasses">
              <h2 id="revisao-repasses" tabIndex={-1} ref={tituloRevisao}>
                {pendente ? "Solicitação aguardando confirmação" : "Revise a apuração"}
              </h2>
              <p>
                {revisao.dados.detalhe.pacienteNome} · Cobrança{" "}
                {revisao.corpo.cobrancaId.slice(0, 8)}
              </p>
              <ul className="rp-servicos">
                {revisao.dados.detalhe.itens.map((i) => (
                  <li key={i.id}>
                    {i.profissionalNome} · {i.servicoNome}
                  </li>
                ))}
              </ul>
              <p>Valores conferidos para esta solicitação.</p>
              <ValoresRepasse conferencia={revisao.dados.conferencia} />
              {pendente ? (
                <>
                  <p>
                    O resultado ainda não foi confirmado nesta tela. O reenvio usa os mesmos dados e
                    a mesma identificação. Mantenha esta aba aberta.
                  </p>
                  <Botao disabled={ocupado} onClick={() => void enviar()}>
                    Reenviar a mesma solicitação
                  </Botao>
                </>
              ) : (
                <>
                  <label className="rp-confirmacao">
                    <input
                      type="checkbox"
                      checked={confirmado}
                      disabled={ocupado}
                      onChange={(e) => setConfirmado(e.target.checked)}
                    />
                    Conferi os valores e o movimento desta apuração.
                  </label>
                  <div className="rp-acoes">
                    <Botao disabled={ocupado || !confirmado} onClick={() => void enviar()}>
                      Confirmar apuração
                    </Botao>
                    <Botao
                      aparencia="secundario"
                      disabled={ocupado}
                      onClick={() => {
                        pedido.current = null;
                        setRevisao(null);
                        setConfirmado(false);
                        focoDepois.current = "revisar-repasses";
                      }}
                    >
                      Voltar à conferência
                    </Botao>
                  </div>
                </>
              )}
            </section>
          ) : (
            <fieldset className="rp-conteudo" disabled={ocupado || pendente}>
              <legend className="sr-only">Conferência financeira de repasses</legend>
              <details className="rp-bloco rp-seletor" open={!dados}>
                <summary>Selecionar cobrança</summary>
                <p>Mais recentes primeiro. O valor exibido é o líquido da cobrança.</p>
                <Botao
                  aparencia="secundario"
                  onClick={() =>
                    void executar(async () => {
                      await carregarLista();
                      notificar("Lista de cobranças atualizada.");
                    })
                  }
                >
                  Atualizar cobranças
                </Botao>
                {lista?.itens.length === 0 && (
                  <p>
                    Nenhuma cobrança registrada. As cobranças cadastradas aparecerão aqui para
                    conferência.
                  </p>
                )}
                {lista && (
                  <ul className="rp-lista">
                    {lista.itens.map((c) => (
                      <li key={c.id}>
                        <div>
                          <h3>{c.pacienteNome}</h3>
                          <p>
                            Vence em {dataCivil(c.vencimento)} · Referência {c.id.slice(0, 8)}
                          </p>
                          <span className="rp-valor-lista">
                            <small>Valor líquido da cobrança</small>
                            <strong>{moeda(c.liquidoCentavos)}</strong>
                          </span>
                        </div>
                        <Botao
                          id={`cobranca-${c.id}`}
                          aparencia="secundario"
                          aria-pressed={selecionada === c.id}
                          aria-label={`Conferir cobrança de ${c.pacienteNome}, referência ${c.id.slice(0, 8)}`}
                          onClick={() => void escolher(c.id)}
                        >
                          Conferir cobrança
                        </Botao>
                      </li>
                    ))}
                  </ul>
                )}
                {lista?.proximo && (
                  <Botao
                    aparencia="secundario"
                    onClick={() =>
                      void executar(async () => {
                        await conta();
                        const l = await get<Lista>("/api/financeiro/cobrancas", {
                          tipo: "lista",
                          depois: lista.proximo!,
                        });
                        await conta();
                        setLista({ itens: [...lista.itens, ...l.itens], proximo: l.proximo });
                        notificar("Mais cobranças carregadas.");
                        if (l.itens[0]) focoDepois.current = `cobranca-${l.itens[0].id}`;
                      })
                    }
                  >
                    Carregar mais cobranças
                  </Botao>
                )}
              </details>
              {selecionada && (
                <div className="rp-acoes">
                  <Botao
                    aparencia="secundario"
                    onClick={() =>
                      void executar(async () => {
                        await carregarSelecao(selecionada);
                        focoDepois.current = "conferencia-repasses";
                        notificar("Conferência atualizada.");
                      })
                    }
                  >
                    Atualizar conferência
                  </Botao>
                </div>
              )}
              {dados && (
                <>
                  <section className="rp-bloco" aria-labelledby="conferencia-repasses">
                    <h2 id="conferencia-repasses" tabIndex={-1}>
                      Conferência da cobrança
                    </h2>
                    <p className="rp-paciente">{dados.detalhe.pacienteNome}</p>
                    <p>
                      Referência {dados.detalhe.id.slice(0, 8)} · Vencimento{" "}
                      {dataCivil(dados.detalhe.vencimento)}
                    </p>
                    <ul className="rp-servicos">
                      {dados.detalhe.itens.map((i) => (
                        <li key={i.id}>
                          {i.profissionalNome} · {i.servicoNome}
                        </li>
                      ))}
                    </ul>
                    {dados.conferencia.base.restricoes.length > 0 ? (
                      <div className="rp-restricoes">
                        <h3>Conferência específica necessária</h3>
                        <ul>
                          {dados.conferencia.base.restricoes.map((r) => (
                            <li key={r}>{restricoes[r]}</li>
                          ))}
                        </ul>
                      </div>
                    ) : (
                      <>
                        <ValoresRepasse conferencia={dados.conferencia} />
                        {!dados.conferencia.podeRegistrar && (
                          <p className="rp-posicao">
                            Esta posição já está registrada no histórico.
                          </p>
                        )}
                        <Botao
                          id="revisar-repasses"
                          disabled={!dados.conferencia.podeRegistrar}
                          onClick={() => void revisar()}
                        >
                          Revisar registro da apuração
                        </Botao>
                      </>
                    )}
                  </section>
                  <HistoricoRepasse
                    dados={dados}
                    fuso={fuso}
                    carregarMais={() =>
                      void executar(async () => {
                        await conta();
                        const h = await get<Historico>(api, {
                          tipo: "historico",
                          cobrancaId: dados.detalhe.id,
                          depois: String(dados.historico.proximo!),
                        });
                        await conta();
                        setDados({
                          ...dados,
                          historico: {
                            itens: [...dados.historico.itens, ...h.itens],
                            proximo: h.proximo,
                          },
                        });
                        notificar("Mais registros do histórico carregados.");
                        focoDepois.current = h.itens[0]
                          ? `apuracao-${h.itens[0].id}`
                          : "historico-repasses";
                      })
                    }
                  />
                </>
              )}
              {!lista && !ocupado && <p>Use Atualizar cobranças para tentar novamente.</p>}
            </fieldset>
          )}
        </>
      )}
    </div>
  );
}
