"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { Botao, EstadoTela } from "@/shared/ui/componentes";
import { useNotificacoes } from "@/shared/ui/notificacoes/Notificacoes";
import { FalhaRequisicao, mutacaoJson } from "@/shared/http/cliente";
import { FormulariosCaixa } from "./formularios";
import {
  dataCivil,
  moeda,
  metodos,
  chavePedido,
  type Dados,
  type Dia,
  type Conferencia,
  type Historico,
  type Lista,
  type Recebimentos,
  type Pedido,
} from "./contratos";
async function consultar<T>(recurso: string, parametros: Record<string, string>): Promise<T> {
  const r = await fetch(`/api/financeiro/${recurso}?${new URLSearchParams(parametros)}`, {
    cache: "no-store",
  });
  if (!r.ok) {
    const j = await r.json();
    throw new FalhaRequisicao(j.erro ?? "Consulta indisponível.", r.status, j.codigo);
  }
  return r.json();
}
export function PainelCaixa({
  usuarioId,
  dataInicial,
  fuso,
}: {
  usuarioId: string;
  dataInicial: string;
  fuso: string;
}) {
  const { notificar } = useNotificacoes();
  const [data, setData] = useState(dataInicial),
    [dados, setDados] = useState<Dados | null>(null),
    [ocupado, setOcupado] = useState(true),
    [negado, setNegado] = useState(false),
    [erro, setErro] = useState(""),
    [mensagem, setMensagem] = useState(""),
    [revisao, setRevisao] = useState<Pedido | null>(null),
    [pendente, setPendente] = useState(false),
    [confirmado, setConfirmado] = useState(false),
    [geracao, setGeracao] = useState(0);
  const trava = useRef(false),
    pedido = useRef<Pedido | null>(null),
    enviado = useRef(false),
    vivo = useRef(true),
    tituloRevisao = useRef<HTMLHeadingElement>(null),
    alerta = useRef<HTMLParagraphElement>(null);
  const conferirConta = useCallback(async () => {
    const r = await fetch("/api/sessao", { cache: "no-store" });
    if (!r.ok)
      throw new FalhaRequisicao("Entre novamente com a conta original para continuar.", 401);
    const j = await r.json();
    if (j.usuario?.id !== usuarioId)
      throw new FalhaRequisicao("A conta mudou. Retorne à conta original para continuar.", 403);
  }, [usuarioId]);
  const carregar = useCallback(
    async (dia: string) => {
      await conferirConta();
      const d = await consultar<Dia>("caixa", { tipo: "dia", data: dia });
      const recebimentos = await consultar<Recebimentos>("caixa", {
        tipo: "recebimentos",
        data: dia,
      });
      const despesas = await consultar<Lista>("despesas", { tipo: "lista" });
      const conferencia = d.caixaId
        ? await consultar<Conferencia>("caixa", { tipo: "conferencia", caixaId: d.caixaId })
        : null;
      const historico = d.caixaId
        ? await consultar<Historico>("caixa", { tipo: "ajustes", caixaId: d.caixaId })
        : null;
      await conferirConta();
      if (vivo.current) {
        setDados({ dia: d, recebimentos, despesas, conferencia, historico });
        setNegado(false);
      }
    },
    [conferirConta],
  );
  function tratar(e: unknown) {
    if (!vivo.current) return;
    if (e instanceof FalhaRequisicao && [401, 403].includes(e.status)) {
      setDados(null);
      setNegado(true);
      setRevisao(null);
      setConfirmado(false);
      if (!enviado.current) pedido.current = null;
    }
    setErro(e instanceof Error ? e.message : "Não foi possível concluir. Tente novamente.");
  }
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
        await carregar(dataInicial);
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
  }, [carregar, dataInicial]);
  useEffect(() => {
    if (revisao) tituloRevisao.current?.focus();
  }, [revisao]);
  useEffect(() => {
    if (erro) alerta.current?.focus();
  }, [erro]);
  useEffect(() => {
    const verificar = () => {
      if (document.visibilityState !== "visible" || trava.current) return;
      void executar(async () => {
        await conferirConta();
        await consultar<Dia>("caixa", { tipo: "dia", data });
        if (negado) await carregar(data);
      });
    };
    const guardar = (e: BeforeUnloadEvent) => {
      if (pedido.current) {
        e.preventDefault();
        e.returnValue = "";
      }
    };
    const navegar = (e: MouseEvent) => {
      if (pedido.current && (e.target as Element)?.closest("a[href]")) {
        e.preventDefault();
        e.stopPropagation();
        setErro(
          enviado.current
            ? "Há uma solicitação sem resultado confirmado. Reenvie a mesma solicitação antes de sair."
            : "Cancele ou confirme a revisão antes de sair.",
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
  async function revisar(p: Pedido) {
    await executar(async () => {
      await conferirConta();
      await consultar<Dia>("caixa", { tipo: "dia", data });
      const congelado = {
        ...p,
        corpo: { ...p.corpo, chavePedido: chavePedido(), usuarioEsperadoId: usuarioId },
      };
      pedido.current = congelado;
      setConfirmado(false);
      setRevisao(congelado);
      setMensagem("");
    });
  }
  async function enviar() {
    const p = pedido.current;
    if (!p || (!confirmado && !enviado.current)) return;
    await executar(async () => {
      await conferirConta();
      enviado.current = true;
      setPendente(true);
      try {
        await mutacaoJson(`/api/financeiro/${p.recurso}`, "POST", p.corpo);
      } catch (e) {
        if (e instanceof FalhaRequisicao && [400, 409, 413, 415].includes(e.status)) {
          enviado.current = false;
          pedido.current = null;
          setPendente(false);
          setRevisao(null);
          setConfirmado(false);
          setDados(null);
          setMensagem(
            "O pedido foi recusado. Atualize os dados e confira os valores antes de preparar outra operação.",
          );
        }
        throw e;
      }
      enviado.current = false;
      pedido.current = null;
      setPendente(false);
      setRevisao(null);
      setConfirmado(false);
      setGeracao((v) => v + 1);
      setMensagem(`${p.titulo}: operação registrada.`);
      await carregar(data);
    });
  }
  const c = dados?.conferencia;
  const atual = c?.ajusteAtual ?? c?.fechamento;
  return (
    <div className="painel-caixa" aria-busy={ocupado}>
      <p role="status" className="caixa-status">
        {ocupado ? "Consultando e validando a operação…" : mensagem}
      </p>
      {erro && (
        <p role="alert" tabIndex={-1} ref={alerta} className="caixa-erro">
          {erro}
        </p>
      )}
      {negado && (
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
            <Botao
              disabled={ocupado}
              onClick={() =>
                void executar(async () => {
                  await carregar(data);
                  if (pedido.current) setRevisao(pedido.current);
                })
              }
            >
              Restaurar acesso
            </Botao>
          }
        />
      )}
      {!negado && (
        <>
          <form
            className="caixa-dia"
            onSubmit={(e) => {
              e.preventDefault();
              void executar(async () => {
                await carregar(data);
                setGeracao((v) => v + 1);
                notificar("Dados atualizados.");
              });
            }}
          >
            <label>
              Dia do caixa
              <input
                required
                type="date"
                value={data}
                disabled={ocupado || !!revisao || pendente}
                onChange={(e) => {
                  setData(e.target.value);
                  setDados(null);
                  setGeracao((v) => v + 1);
                }}
              />
            </label>
            <Botao type="submit" aparencia="secundario" disabled={ocupado || !!revisao || pendente}>
              Atualizar dados
            </Botao>
            <p>
              Dia selecionado: <strong>{dataCivil(data)}</strong>
              <br />
              Fuso da clínica: <strong>{dados?.dia.fusoHorario ?? fuso}</strong>
            </p>
          </form>
          {revisao && (
            <section className="caixa-revisao" aria-labelledby="revisao-caixa">
              <h2 id="revisao-caixa" ref={tituloRevisao} tabIndex={-1}>
                {pendente ? "Solicitação aguardando confirmação" : "Revise antes de confirmar"}
              </h2>
              <h3>{revisao.titulo}</h3>
              <dl>
                {revisao.resumo.map(([k, v], i) => (
                  <div key={i}>
                    <dt>{k}</dt>
                    <dd>{v}</dd>
                  </div>
                ))}
              </dl>
              {pendente ? (
                <>
                  <p>
                    O resultado ainda não foi confirmado nesta tela. O reenvio usa os mesmos dados e
                    a mesma identificação para evitar duplicidade. Mantenha esta aba aberta.
                  </p>
                  <Botao disabled={ocupado} onClick={() => void enviar()}>
                    Reenviar a mesma solicitação
                  </Botao>
                </>
              ) : (
                <>
                  <label className="caixa-escolha">
                    <input
                      type="checkbox"
                      checked={confirmado}
                      onChange={(e) => setConfirmado(e.target.checked)}
                    />
                    Conferi os dados desta operação.
                  </label>
                  <div className="caixa-acoes">
                    <Botao disabled={ocupado || !confirmado} onClick={() => void enviar()}>
                      Confirmar operação
                    </Botao>
                    <Botao
                      aparencia="secundario"
                      disabled={ocupado}
                      onClick={() => {
                        pedido.current = null;
                        setRevisao(null);
                        setConfirmado(false);
                      }}
                    >
                      Voltar e editar
                    </Botao>
                  </div>
                </>
              )}
            </section>
          )}
          {!dados && !ocupado && !revisao && (
            <p>Use Atualizar dados para consultar o dia selecionado.</p>
          )}
          {dados && (
            <fieldset className="caixa-conteudo" disabled={ocupado || !!revisao || pendente}>
              <legend className="sr-only">Gestão de caixa e despesas</legend>
              <section className="caixa-bloco" aria-labelledby="dinheiro-dia">
                <div className="caixa-titulo">
                  <h2 id="dinheiro-dia">Dinheiro físico · {dataCivil(dados.dia.data)}</h2>
                  <strong>{!c ? "Não aberto" : c.fechamento ? "Fechado" : "Aberto"}</strong>
                </div>
                <p>Entradas e saídas em dinheiro no fuso {dados.dia.fusoHorario}.</p>
                {c ? (
                  <>
                    <dl className="caixa-totais">
                      <div>
                        <dt>Saldo inicial</dt>
                        <dd>{moeda(c.saldoInicialCentavos)}</dd>
                      </div>
                      <div>
                        <dt>Recebido em dinheiro</dt>
                        <dd>{moeda(c.recebidoDinheiroCentavos)}</dd>
                      </div>
                      <div>
                        <dt>Despesas em dinheiro</dt>
                        <dd>{moeda(c.despesasDinheiroCentavos)}</dd>
                      </div>
                      <div>
                        <dt>Saldo antes de devoluções</dt>
                        <dd>{moeda(c.esperadoAntesDevolucoesCentavos)}</dd>
                      </div>
                    </dl>
                    {c.movimentosPosterioresAoFechamento && (
                      <p className="caixa-aviso">
                        Há movimentos posteriores à última conferência. Confira novamente e registre
                        um ajuste.
                      </p>
                    )}
                    {atual && (
                      <p>
                        Última contagem registrada: <strong>{moeda(atual.contadoCentavos)}</strong>{" "}
                        · Diferença: {moeda(atual.diferencaCentavos)}.
                      </p>
                    )}
                  </>
                ) : (
                  <p>Declare o saldo inicial em dinheiro para começar a conferência deste dia.</p>
                )}
              </section>
              <FormulariosCaixa key={geracao} dados={dados} revisar={revisar} erro={tratar} />
              <section className="caixa-bloco" aria-labelledby="recebimentos-dia">
                <h2 id="recebimentos-dia">Recebimentos registrados</h2>
                <p>
                  Resumo contábil de {dataCivil(dados.recebimentos.data)} ·{" "}
                  {dados.recebimentos.fusoHorario}. Estornos seguem a data do registro. A contagem
                  física usa a conferência acima.
                </p>
                <div className="caixa-metodos">
                  {dados.recebimentos.porMetodo.map((l) => (
                    <dl key={l.metodo}>
                      <dt className="caixa-metodo">{metodos[l.metodo]}</dt>
                      <div>
                        <dt>Recebido</dt>
                        <dd>{moeda(l.recebidoCentavos)}</dd>
                      </div>
                      <div>
                        <dt>Estornado</dt>
                        <dd>{moeda(l.estornadoCentavos)}</dd>
                      </div>
                      <div>
                        <dt>Líquido</dt>
                        <dd>{moeda(l.liquidoCentavos)}</dd>
                      </div>
                    </dl>
                  ))}
                </div>
              </section>
              {c?.fechamento && (
                <section className="caixa-bloco" aria-labelledby="historico-caixa">
                  <h2 id="historico-caixa">Histórico de conferências</h2>
                  <article>
                    <h3>Fechamento original</h3>
                    <p>
                      {new Date(c.fechamento.criadoEm).toLocaleString("pt-BR", {
                        timeZone: c.fusoHorario,
                      })}{" "}
                      · {c.fusoHorario}
                    </p>
                    <p>
                      Esperado: {moeda(c.fechamento.esperadoCentavos)} · Contado:{" "}
                      {moeda(c.fechamento.contadoCentavos)} · Diferença:{" "}
                      {moeda(c.fechamento.diferencaCentavos)}
                    </p>
                    {c.fechamento.motivoDiferenca && (
                      <p>Justificativa: {c.fechamento.motivoDiferenca}</p>
                    )}
                  </article>
                  {dados.historico?.itens.map((a) => (
                    <article key={a.id}>
                      <h3>Ajuste {a.versao}</h3>
                      <p>
                        {new Date(a.criadoEm).toLocaleString("pt-BR", { timeZone: c.fusoHorario })}{" "}
                        · {c.fusoHorario}
                      </p>
                      <p>{a.motivoAjuste}</p>
                      <p>
                        Esperado: {moeda(a.esperadoCentavos)} · Contado: {moeda(a.contadoCentavos)}{" "}
                        · Diferença: {moeda(a.diferencaCentavos)}
                      </p>
                      {a.motivoDiferenca && <p>Justificativa: {a.motivoDiferenca}</p>}
                    </article>
                  ))}
                  {dados.historico?.proximo && (
                    <Botao
                      aparencia="secundario"
                      onClick={() =>
                        void executar(async () => {
                          await conferirConta();
                          const h = await consultar<Historico>("caixa", {
                            tipo: "ajustes",
                            caixaId: c.caixaId,
                            depois: String(dados.historico!.proximo),
                          });
                          await conferirConta();
                          setDados({
                            ...dados,
                            historico: {
                              itens: [...dados.historico!.itens, ...h.itens],
                              proximo: h.proximo,
                            },
                          });
                          notificar("Mais ajustes carregados.");
                        })
                      }
                    >
                      Carregar ajustes anteriores
                    </Botao>
                  )}
                </section>
              )}
              {dados.despesas.proximo && (
                <Botao
                  aparencia="secundario"
                  onClick={() =>
                    void executar(async () => {
                      await conferirConta();
                      const l = await consultar<Lista>("despesas", {
                        tipo: "lista",
                        depois: dados.despesas.proximo!,
                      });
                      await conferirConta();
                      setDados({
                        ...dados,
                        despesas: {
                          itens: [...dados.despesas.itens, ...l.itens],
                          proximo: l.proximo,
                        },
                      });
                      notificar("Mais despesas carregadas.");
                    })
                  }
                >
                  Carregar mais despesas
                </Botao>
              )}
            </fieldset>
          )}
        </>
      )}
    </div>
  );
}
