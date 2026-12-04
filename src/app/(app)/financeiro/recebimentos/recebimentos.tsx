"use client";
import { useEffect, useRef, useState, useSyncExternalStore, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { Botao, Dialogo, Selo } from "@/shared/ui/componentes";
import { mutacaoJson, FalhaRequisicao } from "@/shared/http/cliente";
import {
  formatarCentavos,
  interpretarCentavos,
  centavosSchema,
} from "@/modules/financeiro/domain/precos";
import { registrarPagamentoSchema } from "@/modules/financeiro/domain/pagamentos";
import type { InicialRecebimentos } from "@/modules/financeiro/infrastructure/recebimentos-pagina";
import type {
  ListaPagamentos,
  DetalhePagamento,
  PendenciasRecebimento,
} from "@/modules/financeiro/application/pagamentos";
type Pendente = PendenciasRecebimento["itens"][number];
type Pedido = ReturnType<typeof registrarPagamentoSchema.parse>;
const metodos = { pix: "Pix", cartao: "Cartão", dinheiro: "Dinheiro", convenio: "Convênio" };
const motivos = {
  erro_lancamento: "Erro de lançamento",
  devolucao: "Devolução",
  duplicidade: "Duplicidade",
};
const assinar = () => () => {};
const numero = (n: number) => `${BigInt(n) / 100n},${String(BigInt(n) % 100n).padStart(2, "0")}`;
const local = (d: Date) => {
  const p = (v: number) => String(v).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
};
function iso(s: string) {
  const d = new Date(s);
  if (!s || !Number.isFinite(d.getTime()) || local(d) !== s)
    throw new Error("Informe data e horário válidos.");
  return d.toISOString();
}
async function get<T>(q: Record<string, string>): Promise<T> {
  const r = await fetch(`/api/financeiro/pagamentos?${new URLSearchParams(q)}`, {
      cache: "no-store",
    }),
    j = await r.json();
  if (!r.ok) throw new FalhaRequisicao(j.erro ?? "Consulta indisponível.", r.status, j.codigo);
  return j;
}
export function PainelRecebimentos({ inicial }: { inicial: InicialRecebimentos }) {
  const router = useRouter(),
    hidratado = useSyncExternalStore(
      assinar,
      () => true,
      () => false,
    ),
    fusoDispositivo = useSyncExternalStore(
      assinar,
      () => Intl.DateTimeFormat().resolvedOptions().timeZone,
      () => "",
    );
  const [pendencias, setPendencias] = useState(inicial.pendencias),
    [lista, setLista] = useState(inicial.lista),
    [detalhe, setDetalhe] = useState<DetalhePagamento | null>(null);
  const [termo, setTermo] = useState(""),
    [buscado, setBuscado] = useState(""),
    [selecao, setSelecao] = useState<{ cobranca: Pendente; valor: string }[]>([]),
    [metodo, setMetodo] = useState(""),
    [recebidoEm, setRecebidoEm] = useState("");
  const [ocupado, setOcupado] = useState(false),
    [erro, setErro] = useState(""),
    [aviso, setAviso] = useState(""),
    [sujo, setSujo] = useState(false),
    [revisao, setRevisao] = useState(false),
    [conferido, setConferido] = useState(false),
    [incerto, setIncerto] = useState(false),
    [negado, setNegado] = useState(false);
  const [dialogo, setDialogo] = useState<"descartar" | "sair" | "estornar" | null>(null),
    [motivo, setMotivo] = useState(""),
    [conferirEstorno, setConferirEstorno] = useState(false),
    [estornoIncerto, setEstornoIncerto] = useState(false);
  const travado = ocupado || incerto || negado;
  const bloqueio = useRef(false),
    chave = useRef(""),
    pendente = useRef<Pedido | null>(null),
    estornoPendente = useRef<{ pagamentoId: string; chavePedido: string; motivo: string } | null>(
      null,
    ),
    erroRef = useRef<HTMLParagraphElement>(null),
    avisoRef = useRef<HTMLParagraphElement>(null),
    revisaoRef = useRef<HTMLHeadingElement>(null),
    detalheRef = useRef<HTMLHeadingElement>(null);
  const civil = (s: string) => s.split("-").reverse().join("/");
  const horario = (s: string) =>
    new Intl.DateTimeFormat("pt-BR", {
      timeZone: inicial.fuso,
      dateStyle: "short",
      timeStyle: "short",
    }).format(new Date(s));
  useEffect(() => {
    if (erro) erroRef.current?.focus();
  }, [erro]);
  useEffect(() => {
    if (aviso) avisoRef.current?.focus();
  }, [aviso]);
  useEffect(() => {
    if (!sujo && !ocupado) return;
    const antes = (e: BeforeUnloadEvent) => e.preventDefault();
    const link = document.getElementById("sair-recebimentos");
    const sair = (e: MouseEvent) => {
      if (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
      e.preventDefault();
      e.stopPropagation();
      if (!bloqueio.current) setDialogo("sair");
    };
    window.addEventListener("beforeunload", antes);
    link?.addEventListener("click", sair, true);
    return () => {
      window.removeEventListener("beforeunload", antes);
      link?.removeEventListener("click", sair, true);
    };
  }, [sujo, ocupado]);
  async function executar(a: () => Promise<void>) {
    if (bloqueio.current || negado) return;
    bloqueio.current = true;
    setOcupado(true);
    setErro("");
    setAviso("");
    try {
      await a();
    } catch (e) {
      setErro(e instanceof Error ? e.message : "Não foi possível concluir. Preserve seus dados.");
      if (e instanceof FalhaRequisicao && [401, 403].includes(e.status)) {
        setNegado(true);
        setLista({ itens: [], proximo: null });
        setPendencias({ itens: [], proximo: null });
        setDetalhe(null);
        setDialogo(null);
      }
    } finally {
      bloqueio.current = false;
      setOcupado(false);
    }
  }
  function mudou() {
    setSujo(true);
    setRevisao(false);
    setConferido(false);
    chave.current = "";
  }
  function limpar() {
    setSelecao([]);
    setMetodo("");
    setRecebidoEm("");
    setSujo(false);
    setRevisao(false);
    setConferido(false);
    setIncerto(false);
    chave.current = "";
    pendente.current = null;
  }
  function alternar(c: Pendente) {
    if (travado) return;
    setSelecao((a) =>
      a.some((s) => s.cobranca.id === c.id)
        ? a.filter((s) => s.cobranca.id !== c.id)
        : a.length < 20
          ? [...a, { cobranca: c, valor: numero(c.saldoCentavos) }]
          : a,
    );
    mudou();
  }
  async function buscar(e?: FormEvent, depois?: string) {
    e?.preventDefault();
    await executar(async () => {
      const t = depois ? buscado : termo;
      const p = await mutacaoJson<PendenciasRecebimento>("/api/financeiro/pagamentos", "POST", {
        acao: "buscar_pendencias",
        termo: t,
        ...(depois ? { depois } : {}),
      });
      setPendencias((a) => (depois ? { itens: [...a.itens, ...p.itens], proximo: p.proximo } : p));
      setBuscado(t);
    });
  }
  async function historico(depois?: string) {
    const l = await get<ListaPagamentos>({ tipo: "lista", ...(depois ? { depois } : {}) });
    setLista((a) => (depois ? { itens: [...a.itens, ...l.itens], proximo: l.proximo } : l));
  }
  async function abrir(id: string) {
    setDetalhe(await get<DetalhePagamento>({ tipo: "detalhe", id }));
    requestAnimationFrame(() => detalheRef.current?.focus());
  }
  async function atualizarApos(id: string, mensagem: string) {
    setAviso(mensagem);
    try {
      await historico();
      const p = await mutacaoJson<PendenciasRecebimento>("/api/financeiro/pagamentos", "POST", {
        acao: "buscar_pendencias",
        termo: buscado,
      });
      setPendencias(p);
      await abrir(id);
    } catch {
      setAviso(
        `${mensagem} Atualize o histórico para conferir a consulta, que não pôde ser carregada.`,
      );
    }
  }
  function valores() {
    return selecao.map((s) => ({
      cobrancaId: s.cobranca.id,
      valorCentavos: interpretarCentavos(s.valor),
    }));
  }
  function total() {
    return centavosSchema.parse(
      Number(valores().reduce((s, v) => s + BigInt(v.valorCentavos), 0n)),
    );
  }
  function montar() {
    chave.current ||= crypto.randomUUID();
    return registrarPagamentoSchema.parse({
      chavePedido: chave.current,
      metodo,
      recebidoEm: iso(recebidoEm),
      valorCentavos: total(),
      alocacoes: valores(),
    });
  }
  function conferir(e: FormEvent) {
    e.preventDefault();
    setErro("");
    try {
      montar();
      setRevisao(true);
      setConferido(false);
      requestAnimationFrame(() => revisaoRef.current?.focus());
    } catch {
      setErro(
        "Selecione cobranças, método e horário e informe valores positivos em reais. Confira o total antes de registrar.",
      );
    }
  }
  async function registrar() {
    await executar(async () => {
      if (!incerto && !conferido) return;
      const d = pendente.current ?? montar();
      pendente.current = d;
      try {
        const p = await mutacaoJson<{ id: string; recibo: string }>(
          "/api/financeiro/pagamentos",
          "POST",
          { acao: "registrar", ...d },
        );
        limpar();
        await atualizarApos(p.id, `Recebimento registrado. Referência: ${p.recibo}.`);
      } catch (e) {
        if (!(e instanceof FalhaRequisicao) || e.status >= 500) {
          setIncerto(true);
          setErro(
            "A resposta do recebimento não foi confirmada. Reenvie a mesma solicitação para consultar ou concluir sem duplicar.",
          );
          return;
        }
        pendente.current = null;
        setConferido(false);
        setRevisao(false);
        throw e;
      }
    });
  }
  async function estornar() {
    await executar(async () => {
      if (
        !detalhe ||
        !conferirEstorno ||
        detalhe.estornado ||
        detalhe.revertidoPorAlocacaoCentavos !== 0
      )
        return;
      estornoPendente.current ??= {
        pagamentoId: detalhe.id,
        chavePedido: crypto.randomUUID(),
        motivo,
      };
      try {
        await mutacaoJson("/api/financeiro/pagamentos", "POST", {
          acao: "estornar",
          ...estornoPendente.current,
        });
        setDialogo(null);
        setEstornoIncerto(false);
        estornoPendente.current = null;
        await atualizarApos(
          detalhe.id,
          "Pagamento estornado integralmente; registro e recibo originais preservados.",
        );
      } catch (e) {
        if (!(e instanceof FalhaRequisicao) || e.status >= 500) {
          setEstornoIncerto(true);
          setErro(
            "Resposta do estorno não confirmada. Reenvie a mesma solicitação sem mudar o motivo.",
          );
          return;
        }
        estornoPendente.current = null;
        throw e;
      }
    });
  }
  let soma: number | null = null;
  try {
    soma = total();
  } catch {}
  return (
    <div className="painel-precos painel-recebimentos" aria-busy={ocupado}>
      {erro && dialogo !== "estornar" && (
        <p className="erro-prontuario" role="alert" tabIndex={-1} ref={erroRef}>
          {erro}
        </p>
      )}
      {aviso && (
        <p className="sucesso-prontuario" role="status" tabIndex={-1} ref={avisoRef}>
          {aviso.split(/(REC-\d+)/).map((t, i) =>
            /^REC-\d+$/.test(t) ? (
              <span className="codigo-recibo" key={i}>
                {t}
              </span>
            ) : (
              t
            ),
          )}
        </p>
      )}
      <div className="grade-recebimentos">
        <section aria-labelledby="registro-recebimento">
          <h2 id="registro-recebimento">Registrar recebimento</h2>
          <form onSubmit={(e) => void buscar(e)}>
            <label htmlFor="buscar-pendencias">Nome do paciente</label>
            <input
              id="buscar-pendencias"
              type="search"
              value={termo}
              maxLength={80}
              disabled={!hidratado || travado}
              onChange={(e) => setTermo(e.target.value)}
            />
            <Botao aparencia="secundario" type="submit" disabled={!hidratado || travado}>
              Atualizar pendências
            </Botao>
          </form>
          {!pendencias.itens.length && <p>Nenhuma cobrança com saldo encontrada.</p>}
          <p className="ajuda-recebimento">Selecione as cobranças que compõem este recebimento.</p>
          <p role="status" aria-live="polite">
            Cobranças selecionadas: {selecao.length} de 20.
          </p>
          <ul className="lista-pendencias">
            {pendencias.itens.map((c) => (
              <li key={c.id}>
                <label className="selecionar-pendencia">
                  <input
                    type="checkbox"
                    disabled={
                      !hidratado ||
                      travado ||
                      (!selecao.some((s) => s.cobranca.id === c.id) && selecao.length >= 20)
                    }
                    checked={selecao.some((s) => s.cobranca.id === c.id)}
                    onChange={() => alternar(c)}
                  />
                  <span>
                    <strong>{c.pacienteNome}</strong>
                    <span>
                      Vencimento: {civil(c.vencimento)} · Saldo: {formatarCentavos(c.saldoCentavos)}
                    </span>
                    <span>Pagador: {c.pagadorNome}</span>
                  </span>
                </label>
                <Selo tom={c.emAtraso ? "perigo" : "neutro"}>
                  {c.emAtraso ? "Vencido" : c.recebimentoParcial ? "Parcial" : "Em aberto"}
                </Selo>
              </li>
            ))}
          </ul>
          {pendencias.proximo && (
            <Botao
              aparencia="secundario"
              disabled={travado}
              onClick={() => void buscar(undefined, pendencias.proximo!)}
            >
              Mais pendências
            </Botao>
          )}
          <form onSubmit={conferir}>
            <fieldset disabled={!hidratado || travado}>
              <legend>Alocações do recebimento</legend>
              {!selecao.length && (
                <p>
                  Selecione até vinte cobranças. Cada valor informado será alocado à respectiva
                  dívida.
                </p>
              )}
              {selecao.map((s, i) => (
                <div className="alocacao-recebimento" key={s.cobranca.id}>
                  <label htmlFor={`alocar-${s.cobranca.id}`}>
                    Valor para {s.cobranca.pacienteNome} · {civil(s.cobranca.vencimento)} (R$)
                  </label>
                  <input
                    id={`alocar-${s.cobranca.id}`}
                    inputMode="decimal"
                    maxLength={20}
                    value={s.valor}
                    onChange={(e) => {
                      setSelecao((a) =>
                        a.map((v, j) => (i === j ? { ...v, valor: e.target.value } : v)),
                      );
                      mudou();
                    }}
                  />
                  <Botao aparencia="discreto" onClick={() => alternar(s.cobranca)}>
                    Remover cobrança de {s.cobranca.pacienteNome}
                  </Botao>
                </div>
              ))}
              <label htmlFor="metodo-recebimento">Forma de pagamento</label>
              <select
                id="metodo-recebimento"
                value={metodo}
                onChange={(e) => {
                  setMetodo(e.target.value);
                  mudou();
                }}
              >
                <option value="">Selecione a forma recebida</option>
                {Object.entries(metodos).map(([v, t]) => (
                  <option value={v} key={v}>
                    {t}
                  </option>
                ))}
              </select>
              <label htmlFor="horario-recebimento">Data e horário do recebimento</label>
              <input
                id="horario-recebimento"
                type="datetime-local"
                value={recebidoEm}
                onChange={(e) => {
                  setRecebidoEm(e.target.value);
                  mudou();
                }}
                aria-describedby="fuso-recebimento"
              />
              <Botao
                aparencia="discreto"
                onClick={() => {
                  setRecebidoEm(local(new Date()));
                  mudou();
                }}
              >
                Usar data e hora atuais
              </Botao>
              <p id="fuso-recebimento" className="ajuda-recebimento">
                Digite no fuso {fusoDispositivo || "do dispositivo"}. A conferência usa{" "}
                {inicial.fuso}. Horário futuro não é aceito.
              </p>
              <p>
                Excesso não vira crédito automático. Ajuste os valores ou selecione outras cobranças
                com saldo.
              </p>
              <div className="acoes-precos">
                <Botao type="submit" disabled={!selecao.length}>
                  Conferir recebimento
                </Botao>
                <Botao
                  aparencia="secundario"
                  disabled={!sujo}
                  onClick={() => setDialogo("descartar")}
                >
                  Descartar rascunho
                </Botao>
              </div>
            </fieldset>
          </form>
          {revisao && soma !== null && (
            <section className="revisao-recebimento" aria-labelledby="conferencia-recebimento">
              <h3 id="conferencia-recebimento" ref={revisaoRef} tabIndex={-1}>
                Conferência do recebimento
              </h3>
              <p>
                {metodos[metodo as keyof typeof metodos]} · {horario(iso(recebidoEm))}
              </p>
              <ol>
                {selecao.map((s) => (
                  <li key={s.cobranca.id}>
                    {s.cobranca.pacienteNome} · {civil(s.cobranca.vencimento)}:{" "}
                    {formatarCentavos(interpretarCentavos(s.valor))}
                  </li>
                ))}
              </ol>
              <p className="total-recebimento">Total recebido: {formatarCentavos(soma)}</p>
              <label className="conferencia-precos">
                <input
                  type="checkbox"
                  checked={conferido}
                  disabled={travado}
                  onChange={(e) => setConferido(e.target.checked)}
                />
                Conferi a forma recebida, o horário e todas as alocações.
              </label>
              <Botao disabled={travado || !conferido} onClick={() => void registrar()}>
                Registrar pagamento
              </Botao>
            </section>
          )}
          {incerto && (
            <Botao disabled={ocupado || negado} onClick={() => void registrar()}>
              Reenviar o mesmo recebimento
            </Botao>
          )}
        </section>
        <section aria-labelledby="historico-recebimentos">
          <div className="titulo-precos">
            <h2 id="historico-recebimentos" tabIndex={-1}>
              Histórico de recebimentos
            </h2>
            <Botao
              aparencia="secundario"
              disabled={ocupado || negado}
              onClick={() => void executar(() => historico())}
            >
              Atualizar histórico
            </Botao>
          </div>
          {!lista.itens.length && <p>Nenhum recebimento registrado.</p>}
          <ul className="lista-recebimentos">
            {lista.itens.map((p) => (
              <li key={p.id}>
                <div className="titulo-precos">
                  <h3>{p.recibo}</h3>
                  <Selo
                    tom={
                      p.estornado
                        ? "neutro"
                        : p.revertidoPorAlocacaoCentavos > 0
                          ? "aviso"
                          : "sucesso"
                    }
                  >
                    {p.estornado
                      ? "Estornado integralmente"
                      : p.revertidoPorAlocacaoCentavos > 0
                        ? p.recebidoLiquidoCentavos === 0
                          ? "Revertido por alocação"
                          : "Reversão parcial por alocação"
                        : "Registrado"}
                  </Selo>
                </div>
                <p className="pacientes-recebimento">
                  {p.pacientes.slice(0, 2).join(" · ")}
                  {p.pacientes.length > 2 ? " · e outros pacientes" : ""}
                </p>
                <p>
                  {metodos[p.metodo as keyof typeof metodos]} · {horario(p.recebidoEm)}
                </p>
                <dl className="valores-recebimento">
                  <div>
                    <dt>Valor original</dt>
                    <dd>{formatarCentavos(p.valorCentavos)}</dd>
                  </div>
                  <div>
                    <dt>Revertido {p.estornado ? "por estorno integral" : "por alocação"}</dt>
                    <dd>
                      {formatarCentavos(
                        p.estornado ? p.valorCentavos : p.revertidoPorAlocacaoCentavos,
                      )}
                    </dd>
                  </div>
                  <div>
                    <dt>Líquido atual</dt>
                    <dd>{formatarCentavos(p.recebidoLiquidoCentavos)}</dd>
                  </div>
                </dl>
                <Botao
                  aparencia="secundario"
                  disabled={ocupado || negado}
                  onClick={() => void executar(() => abrir(p.id))}
                >
                  Ver recebimento {p.recibo}
                </Botao>
              </li>
            ))}
          </ul>
          {lista.proximo && (
            <Botao
              aparencia="secundario"
              disabled={ocupado || negado}
              onClick={() => void executar(() => historico(lista.proximo!))}
            >
              Mais recebimentos
            </Botao>
          )}
        </section>
      </div>
      {detalhe && (
        <section className="detalhe-recebimento" aria-labelledby="detalhe-recebimento">
          <div className="titulo-precos">
            <h2 id="detalhe-recebimento" ref={detalheRef} tabIndex={-1}>
              Detalhe do recebimento
            </h2>
            <Botao
              aparencia="discreto"
              onClick={() => {
                setDetalhe(null);
                document.getElementById("historico-recebimentos")?.focus();
              }}
            >
              Fechar recebimento
            </Botao>
          </div>
          <p>
            <strong>Referência administrativa:</strong>{" "}
            <span className="codigo-recibo">{detalhe.recibo}</span>
          </p>
          <p>
            {detalhe.estornado
              ? "Estornado integralmente"
              : detalhe.revertidoPorAlocacaoCentavos > 0
                ? detalhe.recebidoLiquidoCentavos === 0
                  ? "Revertido por alocação"
                  : "Reversão parcial por alocação"
                : "Registrado"}{" "}
            · {metodos[detalhe.metodo as keyof typeof metodos]} · {horario(detalhe.recebidoEm)}
          </p>
          <dl className="valores-recebimento">
            <div>
              <dt>Valor original</dt>
              <dd>{formatarCentavos(detalhe.valorCentavos)}</dd>
            </div>
            <div>
              <dt>Revertido {detalhe.estornado ? "por estorno integral" : "por alocação"}</dt>
              <dd>
                {formatarCentavos(
                  detalhe.estornado ? detalhe.valorCentavos : detalhe.revertidoPorAlocacaoCentavos,
                )}
              </dd>
            </div>
            <div>
              <dt>Líquido atual</dt>
              <dd>{formatarCentavos(detalhe.recebidoLiquidoCentavos)}</dd>
            </div>
          </dl>
          {detalhe.revertidoPorAlocacaoCentavos > 0 && (
            <p>
              Estorno integral indisponível: este pagamento já possui reversão por alocação. Os
              valores originais permanecem preservados; o registro contábil não comprova devolução
              ou transferência.
            </p>
          )}
          {detalhe.estornadoEm && <p>Estorno registrado em {horario(detalhe.estornadoEm)}.</p>}
          <ul>
            {detalhe.alocacoes.map((a) => (
              <li key={a.cobrancaId}>
                {a.pacienteNome}: alocação original de {formatarCentavos(a.valorCentavos)} · saldo
                atual da cobrança: {formatarCentavos(a.saldoAtualCentavos)}
              </li>
            ))}
          </ul>
          {inicial.podeEstornar &&
            !detalhe.estornado &&
            detalhe.revertidoPorAlocacaoCentavos === 0 && (
              <Botao
                aparencia="perigo"
                disabled={ocupado || negado}
                onClick={() => {
                  setErro("");
                  setMotivo("");
                  setConferirEstorno(false);
                  setEstornoIncerto(false);
                  estornoPendente.current = null;
                  setDialogo("estornar");
                }}
              >
                Estornar pagamento
              </Botao>
            )}
        </section>
      )}
      <Dialogo
        aberto={dialogo !== null}
        titulo={
          dialogo === "estornar"
            ? "Estornar pagamento completo?"
            : "Descartar rascunho de recebimento?"
        }
        descricao={
          dialogo === "estornar"
            ? "Todas as alocações deste pagamento serão compensadas; o registro e o recibo originais permanecem no histórico."
            : "Os campos não registrados serão descartados."
        }
        aoFechar={() => {
          if (!bloqueio.current) setDialogo(null);
        }}
      >
        {dialogo === "estornar" ? (
          <>
            {erro && (
              <p role="alert" className="erro-prontuario" tabIndex={-1} ref={erroRef}>
                {erro}
              </p>
            )}
            <p>
              {detalhe?.recibo} · {detalhe && formatarCentavos(detalhe.valorCentavos)}
            </p>
            <ul>
              {detalhe?.alocacoes.map((a) => (
                <li key={a.cobrancaId}>
                  {a.pacienteNome}: {formatarCentavos(a.valorCentavos)}
                </li>
              ))}
            </ul>
            <label htmlFor="motivo-estorno">Motivo do estorno</label>
            <select
              id="motivo-estorno"
              value={motivo}
              disabled={ocupado || estornoIncerto}
              onChange={(e) => {
                setMotivo(e.target.value);
                estornoPendente.current = null;
              }}
            >
              <option value="">Selecione um motivo</option>
              {Object.entries(motivos).map(([v, t]) => (
                <option value={v} key={v}>
                  {t}
                </option>
              ))}
            </select>
            <label className="conferencia-precos">
              <input
                type="checkbox"
                checked={conferirEstorno}
                disabled={ocupado || estornoIncerto}
                onChange={(e) => setConferirEstorno(e.target.checked)}
              />
              Conferi o pagamento completo e suas alocações.
            </label>
            <Botao
              aparencia="perigo"
              disabled={ocupado || negado || !motivo || !conferirEstorno}
              onClick={() => void estornar()}
            >
              {estornoIncerto ? "Reenviar o mesmo estorno" : "Confirmar estorno integral"}
            </Botao>
            <Botao aparencia="secundario" disabled={ocupado} onClick={() => setDialogo(null)}>
              Voltar sem estornar
            </Botao>
          </>
        ) : (
          <>
            <p>
              {incerto
                ? "Há um recebimento sem resposta confirmada. Consulte o histórico antes de iniciar outro registro."
                : "Os valores ainda não registrados serão descartados."}
            </p>
            <Botao aparencia="secundario" onClick={() => setDialogo(null)}>
              Continuar editando recebimento
            </Botao>
            <Botao
              aparencia="perigo"
              disabled={ocupado}
              onClick={() => {
                const sair = dialogo === "sair";
                limpar();
                setDialogo(null);
                if (sair) router.push("/acesso");
              }}
            >
              Descartar campos de recebimento
            </Botao>
          </>
        )}
      </Dialogo>
    </div>
  );
}
