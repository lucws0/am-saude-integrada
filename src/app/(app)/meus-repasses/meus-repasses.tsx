"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { Botao, EstadoTela } from "@/shared/ui/componentes";
import { useNotificacoes } from "@/shared/ui/notificacoes/Notificacoes";
import { FalhaRequisicao } from "@/shared/http/cliente";
import { moeda } from "../financeiro/repasses/contratos";
import { metodos } from "../financeiro/repasses/liquidacoes/contratos";
import { bloqueios, estados, type Saldo, type Historico } from "./contratos";
const api = "/api/financeiro/meus-repasses";
async function get<T>(parametros: Record<string, string>): Promise<T> {
  const r = await fetch(`${api}?${new URLSearchParams(parametros)}`, { cache: "no-store" });
  let j;
  try {
    j = await r.json();
  } catch {
    throw new FalhaRequisicao("Consulta temporariamente indisponível. Tente novamente.", r.status);
  }
  if (!r.ok)
    throw new FalhaRequisicao(j.erro ?? "Não foi possível consultar seus repasses.", r.status);
  return j;
}
export function MeusRepasses({
  usuarioId,
  profissionalId,
  fuso,
}: {
  usuarioId: string;
  profissionalId: string;
  fuso: string;
}) {
  const { notificar } = useNotificacoes();
  const [saldo, setSaldo] = useState<Saldo | null>(null),
    [historico, setHistorico] = useState<Historico | null>(null),
    [erroSaldo, setErroSaldo] = useState(""),
    [erroHistorico, setErroHistorico] = useState(""),
    [erro, setErro] = useState(""),
    [negado, setNegado] = useState(false),
    [ocupado, setOcupado] = useState(true),
    [mensagem, setMensagem] = useState("");
  const trava = useRef(true),
    vivo = useRef(true),
    geracao = useRef(0),
    foco = useRef<string | null>(null),
    alerta = useRef<HTMLParagraphElement>(null),
    alertaSaldo = useRef<HTMLParagraphElement>(null),
    alertaHistorico = useRef<HTMLParagraphElement>(null);
  const conta = useCallback(async () => {
    const r = await fetch("/api/sessao", { cache: "no-store" });
    if (!r.ok)
      throw new FalhaRequisicao(
        r.status === 401
          ? "Entre novamente com a conta original para consultar seus repasses."
          : "Não foi possível conferir a conta. Tente novamente.",
        r.status,
      );
    const j = await r.json();
    if (j.usuario?.id !== usuarioId)
      throw new FalhaRequisicao(
        "A conta mudou. Retorne à conta original ou abra uma nova consulta em Minha conta.",
        403,
      );
  }, [usuarioId]);
  const validarSaldo = useCallback(
    (s: Saldo) => {
      if (s.profissional.id !== profissionalId)
        throw new FalhaRequisicao(
          "O vínculo profissional mudou. Abra uma nova consulta em Minha conta.",
          403,
        );
    },
    [profissionalId],
  );
  const validarHistorico = useCallback(
    (h: Historico) => {
      if (h.profissionalId !== profissionalId)
        throw new FalhaRequisicao(
          "O vínculo profissional mudou. Abra uma nova consulta em Minha conta.",
          403,
        );
    },
    [profissionalId],
  );
  const ocultar = useCallback((e: unknown) => {
    if (!vivo.current) return;
    setSaldo(null);
    setHistorico(null);
    setErroSaldo("");
    setErroHistorico("");
    setMensagem("");
    if (e instanceof FalhaRequisicao && [401, 403].includes(e.status)) setNegado(true);
    setErro(
      e instanceof FalhaRequisicao
        ? e.message
        : "Não foi possível concluir a consulta. Tente novamente.",
    );
  }, []);
  const carregar = useCallback(async () => {
    await conta();
    const [s, h] = await Promise.allSettled([
      get<Saldo>({ tipo: "saldo" }),
      get<Historico>({ tipo: "historico" }),
    ]);
    await conta();
    for (const r of [s, h])
      if (
        r.status === "rejected" &&
        r.reason instanceof FalhaRequisicao &&
        [401, 403].includes(r.reason.status)
      )
        throw r.reason;
    if (s.status === "fulfilled") validarSaldo(s.value);
    if (h.status === "fulfilled") validarHistorico(h.value);
    if (!vivo.current) return;
    setNegado(false);
    setSaldo(s.status === "fulfilled" ? s.value : null);
    setHistorico(h.status === "fulfilled" ? h.value : null);
    setErroSaldo(
      s.status === "rejected"
        ? "Não foi possível atualizar seu saldo. Tente atualizar a consulta novamente."
        : "",
    );
    setErroHistorico(
      h.status === "rejected"
        ? "Não foi possível atualizar o histórico. Tente atualizar a consulta novamente."
        : "",
    );
    setMensagem(
      s.status === "fulfilled" && h.status === "fulfilled"
        ? "Consulta atualizada."
        : "Parte da consulta está indisponível. Os valores antigos foram removidos.",
    );
  }, [conta, validarSaldo, validarHistorico]);
  async function executar(acao: () => Promise<void>) {
    if (trava.current) return;
    trava.current = true;
    setOcupado(true);
    setErro("");
    try {
      await acao();
    } catch (e) {
      ocultar(e);
    } finally {
      trava.current = false;
      if (vivo.current) setOcupado(false);
    }
  }
  useEffect(() => {
    vivo.current = true;
    const n = ++geracao.current;
    trava.current = true;
    void (async () => {
      try {
        await carregar();
      } catch (e) {
        ocultar(e);
      } finally {
        if (vivo.current && geracao.current === n) {
          trava.current = false;
          setOcupado(false);
        }
      }
    })();
    return () => {
      vivo.current = false;
    };
  }, [carregar, ocultar]);
  useEffect(() => {
    if (erro) alerta.current?.focus();
  }, [erro]);
  useEffect(() => {
    if (!ocupado) {
      if (erroSaldo) alertaSaldo.current?.focus();
      else if (erroHistorico) alertaHistorico.current?.focus();
    }
  }, [ocupado, erroSaldo, erroHistorico]);
  useEffect(() => {
    if (!ocupado && foco.current) {
      document.getElementById(foco.current)?.focus();
      foco.current = null;
    }
  }, [ocupado, historico]);
  useEffect(() => {
    const verificar = () => {
      if (document.visibilityState !== "visible" || trava.current) return;
      void executar(async () => {
        await conta();
        const s = await get<Saldo>({ tipo: "saldo" });
        validarSaldo(s);
        await conta();
      });
    };
    window.addEventListener("focus", verificar);
    document.addEventListener("visibilitychange", verificar);
    return () => {
      window.removeEventListener("focus", verificar);
      document.removeEventListener("visibilitychange", verificar);
    };
  });
  async function mais() {
    if (!historico?.proximo) return;
    await executar(async () => {
      await conta();
      const s = await get<Saldo>({ tipo: "saldo" });
      validarSaldo(s);
      setErroHistorico("");
      let h: Historico;
      try {
        h = await get<Historico>({ tipo: "historico", depois: String(historico.proximo!) });
        validarHistorico(h);
        await conta();
      } catch (e) {
        if (e instanceof FalhaRequisicao && [401, 403].includes(e.status)) throw e;
        // Só preservar páginas após reconfirmar a conta e o vínculo atual.
        await conta();
        validarSaldo(await get<Saldo>({ tipo: "saldo" }));
        await conta();
        setErroHistorico(
          e instanceof FalhaRequisicao
            ? e.message
            : "Não foi possível carregar registros anteriores. Tente novamente.",
        );
        setMensagem(
          "Os registros já carregados foram mantidos. Tente carregar os anteriores novamente.",
        );
        return;
      }
      setHistorico({ profissionalId, itens: [...historico.itens, ...h.itens], proximo: h.proximo });
      notificar("Mais pagamentos carregados.");
      foco.current = h.itens[0] ? `meu-repasse-${h.itens[0].id}` : "historico-proprio";
    });
  }
  return (
    <div className="painel-repasses meus-repasses" aria-busy={ocupado}>
      <p role="status" className="rp-status">
        {ocupado ? "Consultando seus repasses…" : mensagem}
      </p>
      {erro && (
        <p role="alert" ref={alerta} tabIndex={-1} className="rp-erro">
          {erro}
        </p>
      )}
      {negado ? (
        <EstadoTela
          tipo="negado"
          titulo="Acesso à conta original necessário"
          descricao="Seus valores foram ocultados. Entre com a conta original em outra aba para restaurar o acesso. Se o vínculo mudou, abra uma nova consulta em Minha conta."
          acao={
            <Botao disabled={ocupado} onClick={() => void executar(carregar)}>
              Restaurar acesso
            </Botao>
          }
        />
      ) : (
        <>
          <div className="rp-acoes">
            <Botao disabled={ocupado} onClick={() => void executar(carregar)}>
              Atualizar consulta
            </Botao>
          </div>
          <section className="rp-bloco" aria-labelledby="saldo-proprio">
            <h2 id="saldo-proprio" tabIndex={-1}>
              Saldo apurado
            </h2>
            <p>
              Somente apurações de sessões avulsas já registradas. Sessões e recebimentos ainda não
              apurados, pacotes e mensalidades não compõem este saldo.
            </p>
            {erroSaldo && (
              <p role="alert" className="rp-erro" tabIndex={-1} ref={alertaSaldo}>
                {erroSaldo}
              </p>
            )}
            {saldo && (
              <>
                <h3 className="mp-profissional">{saldo.profissional.nome}</h3>
                {saldo.estado !== "conferido" ? (
                  <div className="rp-restricoes">
                    <h3>Conferência pelo financeiro necessária</h3>
                    <p>{bloqueios[saldo.estado]}</p>
                    <p>
                      O saldo ficará disponível após a conferência. Seus pagamentos registrados
                      podem ser consultados abaixo.
                    </p>
                  </div>
                ) : (
                  saldo.saldo && (
                    <>
                      <dl className="rp-valores">
                        <div>
                          <dt>Créditos apurados</dt>
                          <dd>{moeda(saldo.saldo.creditosCentavos)}</dd>
                        </div>
                        <div>
                          <dt>Ajustes negativos</dt>
                          <dd>{moeda(-saldo.saldo.ajustesNegativosCentavos)}</dd>
                        </div>
                        <div className="rp-movimento">
                          <dt>Saldo líquido apurado</dt>
                          <dd>{moeda(saldo.saldo.saldoLiquidoCentavos)}</dd>
                        </div>
                      </dl>
                      <p
                        className={
                          saldo.saldo.ajustesNegativosCentavos > 0
                            ? "rp-ajuste-negativo"
                            : "mp-orientacao"
                        }
                      >
                        {estados[saldo.saldo.estado]}
                      </p>
                      <p>
                        Os registros de pagamento são feitos pelo financeiro. Esta consulta não
                        confirma transferência bancária.
                      </p>
                    </>
                  )
                )}
              </>
            )}
            {!saldo && !ocupado && !erroSaldo && (
              <p>Use Atualizar consulta para carregar seu saldo.</p>
            )}
          </section>
          <section className="rp-bloco" aria-labelledby="historico-proprio">
            <h2 id="historico-proprio" tabIndex={-1}>
              Meus pagamentos registrados
            </h2>
            <p>Horários da clínica: {fuso}.</p>
            {erroHistorico && (
              <p role="alert" className="rp-erro" tabIndex={-1} ref={alertaHistorico}>
                {erroHistorico}
              </p>
            )}
            {historico && (
              <>
                {!historico.itens.length && (
                  <p>Nenhum pagamento ou compensação registrado para você.</p>
                )}
                <ol className="rp-historico">
                  {historico.itens.map((l) => (
                    <li key={l.id}>
                      <h3 tabIndex={-1} id={`meu-repasse-${l.id}`}>
                        Registro {l.versao}
                      </h3>
                      <p>
                        Registrado em{" "}
                        {new Date(l.criadoEm).toLocaleString("pt-BR", {
                          timeZone: fuso,
                        })}
                      </p>
                      <dl>
                        <div>
                          <dt>Créditos</dt>
                          <dd>{moeda(l.creditosCentavos)}</dd>
                        </div>
                        <div>
                          <dt>Ajustes</dt>
                          <dd>{moeda(-l.ajustesNegativosCentavos)}</dd>
                        </div>
                        <div>
                          <dt>Pagamento registrado</dt>
                          <dd>{moeda(l.valorCentavos)}</dd>
                        </div>
                      </dl>
                      {l.liquidadoEm && l.metodo ? (
                        <p>
                          Pagamento declarado:{" "}
                          {metodos[l.metodo as keyof typeof metodos] ?? l.metodo} ·{" "}
                          {new Date(l.liquidadoEm).toLocaleString("pt-BR", {
                            timeZone: fuso,
                          })}
                        </p>
                      ) : (
                        <p>Compensação sem desembolso.</p>
                      )}
                    </li>
                  ))}
                </ol>
                {historico.proximo && (
                  <Botao aparencia="secundario" disabled={ocupado} onClick={() => void mais()}>
                    Carregar pagamentos anteriores
                  </Botao>
                )}
              </>
            )}
          </section>
        </>
      )}
    </div>
  );
}
