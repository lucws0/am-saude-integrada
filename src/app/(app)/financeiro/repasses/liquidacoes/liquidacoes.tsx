"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { Botao, EstadoTela } from "@/shared/ui/componentes";
import { useNotificacoes } from "@/shared/ui/notificacoes/Notificacoes";
import { FalhaRequisicao, mutacaoJson } from "@/shared/http/cliente";
import { instanteLocal } from "@/modules/agenda/domain/recorrencia/semanal";
import { chavePedido, moeda } from "../contratos";
import {
  metodos,
  estados,
  type Profissionais,
  type Dados,
  type Conferencia,
  type Historico,
  type Pedido,
} from "./contratos";
import { ValoresLiquidacao, HistoricoLiquidacoes } from "./valores";
class ErroFormulario extends Error {}
const rascunhoVazio = {
  referencia: "",
  motivo: "",
  compensacao: false,
  metodo: "pix",
  horario: "",
};
const api = "/api/financeiro/repasses/liquidacoes";
async function get<T>(parametros: Record<string, string>): Promise<T> {
  const r = await fetch(`${api}?${new URLSearchParams(parametros)}`, { cache: "no-store" });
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
export function PainelLiquidacoes({ usuarioId, fuso }: { usuarioId: string; fuso: string }) {
  const { notificar } = useNotificacoes();
  const [rascunho, setRascunho] = useState(rascunhoVazio);
  const [lista, setLista] = useState<Profissionais | null>(null),
    [dados, setDados] = useState<Dados | null>(null),
    [selecionado, setSelecionado] = useState<Profissionais["itens"][number] | null>(null),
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
    const l = await get<Profissionais>({ tipo: "profissionais" });
    await conta();
    if (vivo.current) {
      setLista(l);
      setNegado(false);
    }
    return l;
  }, [conta]);
  const carregarSelecao = useCallback(
    async (p: Profissionais["itens"][number]) => {
      await conta();
      let conferencia: Conferencia | null = null,
        bloqueio: string | null = null;
      try {
        conferencia = await get<Conferencia>({ tipo: "conferencia", profissionalId: p.id });
      } catch (e) {
        if (e instanceof FalhaRequisicao && e.status === 409) bloqueio = e.message;
        else throw e;
      }
      const historico = await get<Historico>({ tipo: "historico", profissionalId: p.id });
      await conta();
      const d = {
        profissional: conferencia ? { ...p, nome: conferencia.profissional.nome } : p,
        conferencia,
        bloqueio,
        historico,
      };
      if (vivo.current) {
        setDados(d);
        setSelecionado(d.profissional);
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
      setRascunho(rascunhoVazio);
      setMensagem("");
      setLista(null);
      setDados(null);
      setSelecionado(null);
      setRevisao(null);
      setConfirmado(false);
      if (!enviado.current) {
        pedido.current = null;
        setPendente(false);
      }
    }
    setErro(
      e instanceof FalhaRequisicao || e instanceof ErroFormulario
        ? e.message
        : "Não foi possível concluir. Tente novamente.",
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
        await get<Profissionais>({ tipo: "profissionais" });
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
  async function revisar(form: FormData) {
    if (!dados?.conferencia) return;
    setRascunho({
      referencia: String(form.get("referencia") ?? ""),
      motivo: String(form.get("motivo") ?? ""),
      compensacao: form.has("compensacao"),
      metodo: String(form.get("metodo") ?? "pix"),
      horario: String(form.get("horario") ?? ""),
    });
    await executar(async () => {
      const referencia = String(form.get("referencia") ?? "").trim(),
        motivo = String(form.get("motivo") ?? "").trim(),
        c = dados.conferencia!;
      if (!referencia)
        throw new ErroFormulario(
          "Informe a referência da conferência do pagamento e dos valores anteriores.",
        );
      if (c.plano.exigeConfirmacaoCompensacao && (!form.has("compensacao") || !motivo))
        throw new ErroFormulario("Confirme a compensação e informe seu motivo.");
      const positivo = (c.plano.pagamentoPrevistoCentavos ?? 0) > 0;
      let pagamento: Pedido["corpo"]["pagamento"] = null;
      if (positivo) {
        const h = String(form.get("horario") ?? "");
        if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(h))
          throw new ErroFormulario("Informe a data e o horário do pagamento realizado.");
        let iso: string;
        try {
          iso = instanteLocal(h.slice(0, 10), h.slice(11), fuso).toISOString();
        } catch {
          throw new ErroFormulario(
            "Horário inexistente ou ambíguo no fuso da clínica. Escolha outro horário.",
          );
        }
        pagamento = {
          metodo: String(form.get("metodo")) as keyof typeof metodos,
          liquidadoEm: iso,
        };
      }
      const atual = await carregarSelecao(dados.profissional),
        nova = atual.conferencia;
      if (
        !nova ||
        nova.assinaturaConferencia !== c.assinaturaConferencia ||
        nova.anteriorId !== c.anteriorId
      ) {
        setMensagem("O saldo mudou. Confira os valores atualizados e revise novamente.");
        focoDepois.current = "saldo-liquidacao";
        return;
      }
      if (
        !["a_pagar", "compensacao_necessaria", "compensacao_sem_pagamento"].includes(
          nova.plano.estado,
        )
      )
        throw new ErroFormulario("O saldo atual não permite registrar liquidação.");
      const p: Pedido = {
        dados: atual,
        corpo: Object.freeze({
          acao: "registrar",
          usuarioEsperadoId: usuarioId,
          chavePedido: chavePedido(),
          profissionalId: atual.profissional.id,
          anteriorId: nova.anteriorId,
          assinaturaConferida: nova.assinaturaConferencia,
          confirmarLiquidacao: true,
          referenciaConferencia: referencia,
          compensacao: nova.plano.exigeConfirmacaoCompensacao
            ? { confirmar: true as const, motivo }
            : null,
          pagamento,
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
        r = await mutacaoJson(api, "POST", p.corpo);
      } catch (e) {
        if (e instanceof FalhaRequisicao && [400, 409, 413, 415].includes(e.status)) {
          enviado.current = false;
          pedido.current = null;
          setPendente(false);
          setRevisao(null);
          setDados(null);
          setMensagem("Registro recusado. Atualize o saldo e confira novamente antes de revisar.");
        }
        throw e;
      }
      enviado.current = false;
      pedido.current = null;
      setPendente(false);
      setRevisao(null);
      setConfirmado(false);
      setRascunho(rascunhoVazio);
      setDados(null);
      setSelecionado(p.dados.profissional);
      setMensagem(`Liquidação ${r.versao} de ${p.dados.profissional.nome} registrada.`);
      await carregarSelecao(p.dados.profissional);
      focoDepois.current = "saldo-liquidacao";
    });
  }
  async function restaurar() {
    await executar(async () => {
      await carregarLista();
      const p = pedido.current;
      if (p) {
        setRevisao(p);
        await carregarSelecao(p.dados.profissional);
      }
      notificar("Acesso à conta original restaurado.");
    });
  }
  return (
    <div className="painel-repasses painel-liquidacoes" aria-busy={ocupado}>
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
      ) : revisao ? (
        <section className="rp-revisao" aria-labelledby="revisao-liquidacao">
          <h2 id="revisao-liquidacao" ref={tituloRevisao} tabIndex={-1}>
            {pendente ? "Solicitação aguardando confirmação" : "Revise a liquidação"}
          </h2>
          <h3>{revisao.dados.profissional.nome}</h3>
          <ValoresLiquidacao conferencia={revisao.dados.conferencia!} />
          <p>Referência de conferência: {revisao.corpo.referenciaConferencia}</p>
          {revisao.corpo.compensacao && (
            <p className="rp-ajuste-negativo">
              Compensação confirmada: {revisao.corpo.compensacao.motivo}
            </p>
          )}
          {revisao.corpo.pagamento ? (
            <p>
              Pagamento realizado: {metodos[revisao.corpo.pagamento.metodo]} ·{" "}
              {new Date(revisao.corpo.pagamento.liquidadoEm).toLocaleString("pt-BR", {
                timeZone: fuso,
              })}{" "}
              ({fuso}). Será vinculada uma nova despesa de{" "}
              {moeda(revisao.dados.conferencia!.plano.pagamentoPrevistoCentavos!)}.
            </p>
          ) : (
            <p>Compensação integral, sem pagamento e sem despesa no caixa.</p>
          )}
          <p>Este registro não faz transferência bancária.</p>
          {pendente ? (
            <>
              <p>
                O resultado ainda não foi confirmado nesta tela. Reenvie os mesmos dados e mantenha
                esta aba aberta.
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
                  disabled={ocupado}
                  checked={confirmado}
                  onChange={(e) => setConfirmado(e.target.checked)}
                />
                Conferi o saldo, os ajustes e o registro declarado desta liquidação.
              </label>
              <div className="rp-acoes">
                <Botao disabled={ocupado || !confirmado} onClick={() => void enviar()}>
                  Confirmar liquidação
                </Botao>
                <Botao
                  aparencia="secundario"
                  disabled={ocupado}
                  onClick={() => {
                    pedido.current = null;
                    setRevisao(null);
                    setConfirmado(false);
                    focoDepois.current = "revisar-liquidacao";
                  }}
                >
                  Voltar ao saldo
                </Botao>
              </div>
            </>
          )}
        </section>
      ) : (
        <fieldset className="rp-conteudo" disabled={ocupado || pendente}>
          <legend className="sr-only">Liquidação financeira de repasses</legend>
          <details className="rp-bloco rp-seletor" open={!dados}>
            <summary>Selecionar profissional</summary>
            <p>Inclui profissionais inativos para consulta e liquidação de direitos anteriores.</p>
            <Botao
              aparencia="secundario"
              onClick={() =>
                void executar(async () => {
                  await carregarLista();
                  notificar("Profissionais atualizados.");
                })
              }
            >
              Atualizar profissionais
            </Botao>
            {lista?.itens.length === 0 && <p>Nenhum profissional cadastrado para consulta.</p>}
            <ul className="rp-lista">
              {lista?.itens.map((p) => (
                <li key={p.id}>
                  <div>
                    <h3>{p.nome}</h3>
                    <p>{p.ativo ? "Profissional ativo" : "Profissional inativo"}</p>
                  </div>
                  <Botao
                    id={`profissional-${p.id}`}
                    aparencia="secundario"
                    aria-pressed={selecionado?.id === p.id}
                    aria-label={`Conferir saldo de ${p.nome}`}
                    onClick={() =>
                      void executar(async () => {
                        setMensagem("");
                        setDados(null);
                        setSelecionado(p);
                        setRascunho(rascunhoVazio);
                        await carregarSelecao(p);
                        focoDepois.current = "saldo-liquidacao";
                      })
                    }
                  >
                    Conferir saldo
                  </Botao>
                </li>
              ))}
            </ul>
            {lista?.proximo && (
              <Botao
                aparencia="secundario"
                onClick={() =>
                  void executar(async () => {
                    await conta();
                    const l = await get<Profissionais>({
                      tipo: "profissionais",
                      depois: lista.proximo!,
                    });
                    await conta();
                    setLista({ itens: [...lista.itens, ...l.itens], proximo: l.proximo });
                    notificar("Mais profissionais carregados.");
                    if (l.itens[0]) focoDepois.current = `profissional-${l.itens[0].id}`;
                  })
                }
              >
                Carregar mais profissionais
              </Botao>
            )}
          </details>
          {selecionado && (
            <Botao
              aparencia="secundario"
              onClick={() =>
                void executar(async () => {
                  setDados(null);
                  await carregarSelecao(selecionado);
                  focoDepois.current = "saldo-liquidacao";
                  notificar("Saldo atualizado.");
                })
              }
            >
              Atualizar saldo
            </Botao>
          )}
          {dados && (
            <>
              <section className="rp-bloco" aria-labelledby="saldo-liquidacao">
                <h2 id="saldo-liquidacao" tabIndex={-1}>
                  Saldo do profissional
                </h2>
                <h3>{dados.profissional.nome}</h3>
                {!dados.profissional.ativo && (
                  <p>Profissional inativo. Direitos anteriores continuam sujeitos à conferência.</p>
                )}
                {dados.bloqueio ? (
                  <div className="rp-restricoes">
                    <h3>Conferência necessária</h3>
                    <p>{dados.bloqueio}</p>
                    <p>
                      Atualize as apurações ou confira as bases incompatíveis antes de liquidar. O
                      histórico permanece disponível abaixo.
                    </p>
                  </div>
                ) : (
                  dados.conferencia && (
                    <>
                      <ValoresLiquidacao conferencia={dados.conferencia} />
                      <p
                        className={
                          dados.conferencia.plano.exigeConfirmacaoCompensacao
                            ? "rp-ajuste-negativo"
                            : "rp-posicao"
                        }
                      >
                        {estados[dados.conferencia.plano.estado]}
                      </p>
                      {["a_pagar", "compensacao_necessaria", "compensacao_sem_pagamento"].includes(
                        dados.conferencia.plano.estado,
                      ) && (
                        <form
                          className="rl-form"
                          aria-label="Preparar liquidação"
                          onSubmit={(e) => {
                            e.preventDefault();
                            void revisar(new FormData(e.currentTarget));
                          }}
                        >
                          <label>
                            Referência da conferência
                            <input
                              name="referencia"
                              defaultValue={rascunho.referencia}
                              required
                              maxLength={160}
                              aria-describedby="referencia-ajuda"
                            />
                          </label>
                          <p id="referencia-ajuda">
                            Informe a referência usada para conferir este pagamento e os valores já
                            pagos, inclusive fora do sistema. Não inclua informações clínicas.
                          </p>
                          {dados.conferencia.plano.exigeConfirmacaoCompensacao && (
                            <>
                              <label className="rp-confirmacao">
                                <input
                                  name="compensacao"
                                  type="checkbox"
                                  required
                                  defaultChecked={rascunho.compensacao}
                                />
                                Conferi e concordo com a compensação dos ajustes negativos.
                              </label>
                              <label>
                                Motivo da compensação
                                <textarea
                                  name="motivo"
                                  required
                                  maxLength={500}
                                  rows={3}
                                  defaultValue={rascunho.motivo}
                                />
                              </label>
                            </>
                          )}
                          {(dados.conferencia.plano.pagamentoPrevistoCentavos ?? 0) > 0 && (
                            <>
                              <div className="rl-campo">
                                <label htmlFor="liquidacao-metodo">
                                  Forma do pagamento realizado
                                </label>
                                <select
                                  id="liquidacao-metodo"
                                  name="metodo"
                                  defaultValue={rascunho.metodo}
                                >
                                  {Object.entries(metodos).map(([v, n]) => (
                                    <option key={v} value={v}>
                                      {n}
                                    </option>
                                  ))}
                                </select>
                              </div>
                              <label>
                                Data e hora do pagamento realizado
                                <input
                                  name="horario"
                                  defaultValue={rascunho.horario}
                                  type="datetime-local"
                                  required
                                  aria-describedby="horario-ajuda"
                                />
                              </label>
                              <p id="horario-ajuda">
                                Use o horário da clínica ({fuso}). A data define o dia do caixa e
                                não pode estar no futuro.
                              </p>
                            </>
                          )}
                          <Botao id="revisar-liquidacao" type="submit">
                            Revisar liquidação
                          </Botao>
                        </form>
                      )}
                    </>
                  )
                )}
              </section>
              <section className="rp-bloco" aria-labelledby="historico-liquidacoes">
                <h2 id="historico-liquidacoes" tabIndex={-1}>
                  Histórico de liquidações
                </h2>
                <HistoricoLiquidacoes historico={dados.historico} fuso={fuso} />
                {dados.historico.proximo && (
                  <Botao
                    aparencia="secundario"
                    onClick={() =>
                      void executar(async () => {
                        await conta();
                        const h = await get<Historico>({
                          tipo: "historico",
                          profissionalId: dados.profissional.id,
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
                        notificar("Mais liquidações carregadas.");
                        focoDepois.current = h.itens[0]
                          ? `liquidacao-${h.itens[0].id}`
                          : "historico-liquidacoes";
                      })
                    }
                  >
                    Carregar liquidações anteriores
                  </Botao>
                )}
              </section>
            </>
          )}
          {!lista && !ocupado && <p>Use Atualizar profissionais para tentar novamente.</p>}
        </fieldset>
      )}
    </div>
  );
}
