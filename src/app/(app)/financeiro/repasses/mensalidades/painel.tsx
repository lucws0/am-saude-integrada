"use client";
import { useRef, useState } from "react";
import Link from "next/link";
import { Botao } from "@/shared/ui/componentes";
import { useNotificacoes } from "@/shared/ui/notificacoes/Notificacoes";
import { mutacaoJson, FalhaRequisicao } from "@/shared/http/cliente";
import { interpretarCentavos } from "@/modules/financeiro/domain/precos";
import {
  centavos,
  entradaMoeda,
  regrasMensais,
  type Painel,
  type PreviaCondicoes,
  type PreviaComposicao,
  type Unidade,
  type Historicos,
} from "./contratos";
const api = "/api/financeiro/repasses/mensalidades";
class ErroFormularioMensal extends Error {}
function valorDeclarado(entrada: string) {
  try {
    return interpretarCentavos(entrada);
  } catch {
    throw new ErroFormularioMensal(
      "Informe o valor com vírgula e até duas casas decimais, por exemplo 120,00.",
    );
  }
}
async function consultar<T>(id: string, tipo = "conferencia", depois?: number): Promise<T> {
  const qs = new URLSearchParams({ cobrancaId: id, tipo });
  if (depois) qs.set("depois", String(depois));
  const r = await fetch(`${api}?${qs}`, { cache: "no-store" });
  const d = await r.json();
  if (!r.ok)
    throw new FalhaRequisicao(d.erro ?? "Consulta temporariamente indisponível.", r.status);
  return d;
}
export function PainelMensal({
  usuarioId,
  admin,
  fuso,
}: {
  usuarioId: string;
  admin: boolean;
  fuso: string;
}) {
  const { notificar } = useNotificacoes();
  const [entrada, setEntrada] = useState(""),
    [id, setId] = useState(""),
    [painel, setPainel] = useState<Painel | null>(null);
  const [erro, setErro] = useState(""),
    [aviso, setAviso] = useState(""),
    [ocupado, setOcupado] = useState(false);
  const [quantidade, setQuantidade] = useState(""),
    [tipo, setTipo] = useState<"fixo" | "percentual">("fixo"),
    [valor, setValor] = useState("");
  const [refFonte, setRefFonte] = useState(""),
    [refCond, setRefCond] = useState(""),
    [refPol, setRefPol] = useState(""),
    [refComp, setRefComp] = useState("");
  const [confPol, setConfPol] = useState(false),
    [confCond, setConfCond] = useState(false),
    [confComp, setConfComp] = useState(false),
    [confApuro, setConfApuro] = useState(false);
  const [prevCond, setPrevCond] = useState<PreviaCondicoes | null>(null),
    [prevComp, setPrevComp] = useState<PreviaComposicao | null>(null),
    [unidades, setUnidades] = useState<Unidade[]>([]);
  const [historicos, setHistoricos] = useState<Partial<Historicos>>({});
  const trava = useRef(false),
    pedido = useRef<Record<string, unknown> | null>(null);
  const [pendente, setPendente] = useState(false);
  const resultados = useRef<HTMLDivElement>(null);
  async function carregar(cobrancaId: string) {
    const p = await consultar<Painel>(cobrancaId);
    setId(cobrancaId);
    setPainel(p);
    setPrevCond(null);
    setPrevComp(null);
    setHistoricos({});
    setConfPol(false);
    setConfCond(false);
    setConfComp(false);
    setConfApuro(false);
    const c = p.condicoes.ultima?.condicoes;
    setQuantidade(c ? String(c.quantidade) : "");
    setTipo(c?.orcamento.regra.tipo ?? "fixo");
    setValor(
      c
        ? c.orcamento.regra.tipo === "fixo"
          ? entradaMoeda(c.orcamento.regra.valorCentavos)
          : entradaMoeda(c.orcamento.regra.pontosBase)
        : "",
    );
    setRefFonte(c?.orcamento.referenciaFonte ?? "");
    setRefCond(c?.referenciaValidacao ?? "");
    setRefComp("");
    setUnidades(
      p.composicao.ultima?.snapshot.unidades.map((u) => ({
        ordem: u.ordem,
        vinculoId: u.sessaoId,
        base: entradaMoeda(u.baseCentavos),
        comissao: entradaMoeda(u.comissaoCentavos),
        elegivel: u.elegivel,
      })) ?? [],
    );
    resultados.current?.focus();
  }
  async function executar(fn: () => Promise<void>) {
    if (trava.current) return;
    trava.current = true;
    setOcupado(true);
    setErro("");
    setAviso("");
    try {
      await fn();
    } catch (e) {
      const status = e instanceof FalhaRequisicao ? e.status : 0;
      if ([400, 409, 413, 415].includes(status)) {
        pedido.current = null;
        setPendente(false);
        setPrevCond(null);
        setPrevComp(null);
        setConfCond(false);
        setConfComp(false);
        setConfApuro(false);
      }
      if ([401, 403].includes(status)) setPainel(null);
      setErro(
        e instanceof FalhaRequisicao
          ? e.message
          : e instanceof ErroFormularioMensal
            ? e.message
            : "Não foi possível concluir a operação.",
      );
    } finally {
      setOcupado(false);
      trava.current = false;
    }
  }
  async function gravar(acao: string, dados: Record<string, unknown>) {
    pedido.current ??= {
      ...dados,
      acao,
      usuarioEsperadoId: usuarioId,
      chavePedido: crypto.randomUUID(),
    };
    setPendente(true);
    await mutacaoJson(api, "POST", pedido.current);
    pedido.current = null;
    setPendente(false);
    await carregar(id);
    notificar("Registro concluído. As fontes e posições foram atualizadas.");
  }
  function mudarCondicoes() {
    setPrevCond(null);
    setConfCond(false);
  }
  function dadosCondicoes() {
    const q = Number(quantidade);
    if (!Number.isInteger(q) || q < 1 || q > 1000)
      throw new ErroFormularioMensal("Informe de 1 a 1.000 unidades.");
    const regra =
      tipo === "fixo"
        ? { tipo: "fixo", valorCentavos: valorDeclarado(valor) }
        : { tipo: "percentual", pontosBase: valorDeclarado(valor) };
    if (regra.tipo === "percentual" && regra.pontosBase! > 10000)
      throw new ErroFormularioMensal("O percentual não pode exceder 100%.");
    return {
      cobrancaId: id,
      quantidade: q,
      regra,
      referenciaFonte: refFonte,
      referenciaValidacao: refCond,
    };
  }
  function editarUnidade(i: number, valor: Partial<Unidade>) {
    setUnidades((a) => a.map((u, n) => (n === i ? { ...u, ...valor } : u)));
    setPrevComp(null);
    setConfComp(false);
  }
  function decisoes() {
    return unidades.map((u) => ({
      ordem: u.ordem,
      vinculoId: u.vinculoId,
      baseCentavos: valorDeclarado(u.base),
      comissaoCentavos: valorDeclarado(u.comissao),
      elegivel: u.elegivel,
    }));
  }
  async function historico<K extends keyof Historicos>(tipo: K, depois?: number) {
    const h = await consultar<Historicos[K]>(id, tipo, depois);
    setHistoricos((a) => ({ ...a, [tipo]: h }));
  }
  const bloqueado = ocupado || pendente;
  const fonte = painel?.composicao.fontes.fonte;
  const vinculos = fonte?.modalidade === "mensalidade" ? fonte.vinculos : null;
  return (
    <div className="painel-repasses mensal-painel" aria-busy={ocupado}>
      <p>
        {admin
          ? "Administrador: declare a política, as condições e a composição; registre a apuração após conferência."
          : "Financeiro: consulte as declarações e registre a apuração da composição aprovada. Aprovações exigem administrador."}
      </p>
      <form
        className="rp-bloco"
        onSubmit={(e) => {
          e.preventDefault();
          void executar(() => carregar(entrada.trim()));
        }}
      >
        <label htmlFor="mensal-cobranca">ID da cobrança mensal (UUID completo)</label>
        <input
          id="mensal-cobranca"
          value={entrada}
          onChange={(e) => setEntrada(e.target.value)}
          required
          disabled={bloqueado}
        />
        <Botao type="submit" disabled={bloqueado}>
          Conferir competência
        </Botao>
      </form>
      {ocupado && <p role="status">Conferindo fontes e registros…</p>}
      {erro && (
        <p role="alert" className="erro-form">
          {erro}
        </p>
      )}
      {aviso && <p role="status">{aviso}</p>}
      {pendente && (
        <section className="rp-bloco">
          <p>
            Um pedido foi enviado sem confirmação de conclusão. Reenvie o mesmo pedido para evitar
            duplicidade.
          </p>
          <Botao
            type="button"
            disabled={ocupado}
            onClick={() => void executar(() => gravar(String(pedido.current?.acao ?? ""), {}))}
          >
            Reenviar o mesmo pedido
          </Botao>
        </section>
      )}
      <div ref={resultados} tabIndex={-1}>
        {painel && (
          <>
            <section className="rp-bloco">
              <h2>1. Fonte da competência</h2>
              {painel.condicoes.fonte ? (
                <dl className="rp-valores">
                  <div>
                    <dt>Competência</dt>
                    <dd>{painel.condicoes.fonte.origem.competencia}</dd>
                  </div>
                  <div>
                    <dt>Valor mensal preservado</dt>
                    <dd>{centavos(painel.condicoes.fonte.origem.valorMensalCentavos)}</dd>
                  </div>
                  <div>
                    <dt>Política</dt>
                    <dd>Versão {painel.politica.ultima?.versao}</dd>
                  </div>
                </dl>
              ) : (
                <p>
                  A cobrança precisa ter um único item mensal, sem desconto ou cancelamento, e uma
                  política mensal declarada.
                </p>
              )}
              {painel.composicao.fontes.restricoes.length > 0 && (
                <div>
                  <p>Conferências necessárias:</p>
                  <ul>
                    {painel.composicao.fontes.restricoes.map((r) => (
                      <li key={r}>
                        {(
                          {
                            politica_ausente: "Declare a política mensal.",
                            comissao_mensal_nao_definida:
                              "Registre o orçamento mensal de comissão.",
                            unidades_mensais_nao_definidas:
                              "Registre a quantidade contratual de unidades.",
                            condicoes_mensais_desatualizadas:
                              "Confira novamente as condições após a alteração da fonte ou política.",
                            vinculos_excedem_unidades_mensais:
                              "Há mais sessões vinculadas do que unidades declaradas.",
                            sessao_requer_conferencia:
                              "Uma sessão requer conferência de sua origem ou compensação.",
                            estrutura_nao_suportada:
                              "A cobrança não corresponde ao formato mensal suportado.",
                            cobranca_cancelada: "A cobrança foi cancelada.",
                          } as Record<string, string>
                        )[r] ?? "A fonte exige conferência específica."}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {admin && (
                <details>
                  <summary>
                    {painel.politica.ultima
                      ? "Declarar revisão da política mensal"
                      : "Declarar política mensal"}
                  </summary>
                  <p>
                    Rateio por maiores médias; unidades sem uso mantêm reservas; faltas e
                    cancelamentos exigem conferência; comissão alocada explicitamente por unidade,
                    até 1.000 unidades. Uma revisão exige reconferir condições e composição.
                  </p>
                  <fieldset disabled={bloqueado}>
                    <legend>Validação da política</legend>
                    <label>
                      Referência da validação
                      <input
                        value={refPol}
                        onChange={(e) => {
                          setRefPol(e.target.value);
                          setConfPol(false);
                        }}
                        maxLength={160}
                      />
                    </label>
                    <label className="mensal-check">
                      <input
                        type="checkbox"
                        checked={confPol}
                        onChange={(e) => setConfPol(e.target.checked)}
                      />
                      Conferi e aprovo explicitamente os critérios descritos.
                    </label>
                    <Botao
                      type="button"
                      disabled={!confPol || !refPol.trim()}
                      onClick={() =>
                        void executar(() =>
                          gravar("politica", {
                            modalidade: "mensalidade",
                            anteriorId: painel.politica.ultima?.id ?? null,
                            confirmarAprovacao: true,
                            referenciaValidacao: refPol,
                            regras: regrasMensais,
                          }),
                        )
                      }
                    >
                      Registrar política mensal
                    </Botao>
                  </fieldset>
                </details>
              )}
            </section>
            <section className="rp-bloco">
              <h2>2. Condições mensais</h2>
              {painel.condicoes.ultima ? (
                <p>
                  Versão {painel.condicoes.ultima.versao}:{" "}
                  {painel.condicoes.ultima.condicoes.quantidade} unidades; orçamento total{" "}
                  {centavos(painel.condicoes.ultima.condicoes.orcamento.comissaoTotalCentavos)}.
                </p>
              ) : (
                <p>Nenhuma condição declarada. A quantidade não será deduzida da agenda.</p>
              )}
              {admin && (
                <fieldset disabled={bloqueado || !painel.condicoes.podeDeclarar}>
                  <legend>Quantidade e orçamento contratual</legend>
                  <div className="mensal-campos">
                    <label>
                      Quantidade de unidades
                      <input
                        type="number"
                        min={1}
                        max={1000}
                        value={quantidade}
                        onChange={(e) => {
                          setQuantidade(e.target.value);
                          mudarCondicoes();
                        }}
                      />
                    </label>
                    <label>
                      Regra mensal
                      <select
                        value={tipo}
                        onChange={(e) => {
                          setTipo(e.target.value as "fixo" | "percentual");
                          setValor("");
                          mudarCondicoes();
                        }}
                      >
                        <option value="fixo">Valor fixo mensal</option>
                        <option value="percentual">Percentual sobre o valor mensal total</option>
                      </select>
                    </label>
                    <label>
                      {tipo === "fixo" ? "Comissão mensal total (R$)" : "Percentual mensal (%)"}
                      <input
                        inputMode="decimal"
                        value={valor}
                        onChange={(e) => {
                          setValor(e.target.value);
                          mudarCondicoes();
                        }}
                        placeholder={tipo === "fixo" ? "Ex.: 120,00" : "Ex.: 40,00"}
                      />
                    </label>
                    <label>
                      Referência da fonte contratual
                      <input
                        maxLength={160}
                        value={refFonte}
                        onChange={(e) => {
                          setRefFonte(e.target.value);
                          mudarCondicoes();
                        }}
                      />
                    </label>
                    <label>
                      Referência da conferência
                      <input
                        maxLength={160}
                        value={refCond}
                        onChange={(e) => {
                          setRefCond(e.target.value);
                          mudarCondicoes();
                        }}
                      />
                    </label>
                  </div>
                  <p>
                    Regra fixa significa orçamento total do mês, sem multiplicar pela quantidade.
                  </p>
                  <Botao
                    type="button"
                    onClick={() =>
                      void executar(async () => {
                        setPrevCond(
                          await mutacaoJson<PreviaCondicoes>(api, "POST", {
                            ...dadosCondicoes(),
                            acao: "simular_condicoes",
                            usuarioEsperadoId: usuarioId,
                          }),
                        );
                        setConfCond(false);
                      })
                    }
                  >
                    Simular condições
                  </Botao>
                  {prevCond && (
                    <>
                      <p>
                        Orçamento conferido:{" "}
                        {centavos(prevCond.condicoes.orcamento.comissaoTotalCentavos)} para{" "}
                        {prevCond.condicoes.quantidade} unidades.
                      </p>
                      <label className="mensal-check">
                        <input
                          type="checkbox"
                          checked={confCond}
                          onChange={(e) => setConfCond(e.target.checked)}
                        />
                        Conferi a declaração administrativa e os valores desta competência.
                      </label>
                      <Botao
                        type="button"
                        disabled={!confCond}
                        onClick={() =>
                          void executar(() =>
                            gravar("declarar", {
                              ...dadosCondicoes(),
                              anteriorId: prevCond.anteriorId,
                              fonteConferida: prevCond.fonteConferida,
                              confirmarDeclaracaoAdministrativa: true,
                            }),
                          )
                        }
                      >
                        Registrar condições
                      </Botao>
                    </>
                  )}
                </fieldset>
              )}
            </section>
            <section className="rp-bloco">
              <h2>3. Composição por unidade</h2>
              <p>
                Distribua base e comissão explicitamente. Unidades sem sessão mantêm sua parcela
                reservada. As somas devem conservar o valor e o orçamento mensal.
              </p>
              {painel.composicao.ultima && (
                <p>
                  Última composição: versão {painel.composicao.ultima.versao}.{" "}
                  {painel.composicao.fontes.composicaoAprovada
                    ? "Fontes conferidas."
                    : "As fontes mudaram; reconfira a composição."}
                </p>
              )}
              <fieldset
                disabled={bloqueado || !admin || painel.composicao.fontes.restricoes.length > 0}
              >
                <legend>Unidades declaradas</legend>
                <ol className="mensal-unidades">
                  {unidades.map((u, i) => (
                    <li key={i}>
                      <div className="mensal-campos">
                        <label>
                          Ordem
                          <input
                            type="number"
                            min={1}
                            max={1000}
                            value={u.ordem}
                            onChange={(e) => editarUnidade(i, { ordem: Number(e.target.value) })}
                          />
                        </label>
                        <label>
                          Vínculo
                          <select
                            value={u.vinculoId ?? ""}
                            onChange={(e) =>
                              editarUnidade(i, {
                                vinculoId: e.target.value || null,
                                elegivel: false,
                              })
                            }
                          >
                            <option value="">Sem sessão — reserva</option>
                            {u.vinculoId &&
                              !vinculos?.some((v) => v.referenciaId === u.vinculoId) && (
                                <option value={u.vinculoId}>
                                  Vínculo anterior — exige conferência
                                </option>
                              )}
                            {vinculos?.map((v) => (
                              <option key={v.referenciaId} value={v.referenciaId}>
                                {v.referenciaId} · {v.status}
                              </option>
                            ))}
                          </select>
                        </label>
                        <label>
                          Base da unidade (R$)
                          <input
                            inputMode="decimal"
                            value={u.base}
                            onChange={(e) => editarUnidade(i, { base: e.target.value })}
                          />
                        </label>
                        <label>
                          Comissão da unidade (R$)
                          <input
                            inputMode="decimal"
                            value={u.comissao}
                            onChange={(e) => editarUnidade(i, { comissao: e.target.value })}
                          />
                        </label>
                      </div>
                      <label className="mensal-check">
                        <input
                          type="checkbox"
                          disabled={!u.vinculoId}
                          checked={u.elegivel}
                          onChange={(e) => editarUnidade(i, { elegivel: e.target.checked })}
                        />
                        Declaro esta unidade elegível após conferir atendimento e cobertura.
                      </label>
                      <button
                        type="button"
                        onClick={() => {
                          setUnidades((a) => a.filter((_, n) => i !== n));
                          setPrevComp(null);
                          setConfComp(false);
                        }}
                      >
                        Remover unidade {u.ordem}
                      </button>
                    </li>
                  ))}
                </ol>
                <Botao
                  type="button"
                  disabled={unidades.length >= 1000}
                  onClick={() => {
                    setUnidades((a) => [
                      ...a,
                      {
                        ordem: Math.max(0, ...a.map((u) => u.ordem)) + 1,
                        vinculoId: null,
                        base: "",
                        comissao: "",
                        elegivel: false,
                      },
                    ]);
                    setPrevComp(null);
                    setConfComp(false);
                  }}
                >
                  Adicionar unidade
                </Botao>
                <Botao
                  type="button"
                  disabled={!unidades.length}
                  onClick={() =>
                    void executar(async () => {
                      setPrevComp(
                        await mutacaoJson<PreviaComposicao>(api, "POST", {
                          usuarioEsperadoId: usuarioId,
                          acao: "simular_composicao",
                          cobrancaId: id,
                          unidades: decisoes(),
                        }),
                      );
                      setConfComp(false);
                    })
                  }
                >
                  Simular composição
                </Botao>
                {prevComp && (
                  <>
                    <dl className="rp-valores">
                      <div>
                        <dt>Direito simulado</dt>
                        <dd>{centavos(prevComp.calculo.direitoAtualCentavos)}</dd>
                      </div>
                      <div>
                        <dt>Recebido reservado</dt>
                        <dd>{centavos(prevComp.calculo.recebidoReservadoAtualCentavos)}</dd>
                      </div>
                    </dl>
                    <p>Esta simulação ainda não é uma apuração nem um pagamento.</p>
                    <label>
                      Referência da aprovação
                      <input
                        maxLength={160}
                        value={refComp}
                        onChange={(e) => {
                          setRefComp(e.target.value);
                          setConfComp(false);
                        }}
                      />
                    </label>
                    <label className="mensal-check">
                      <input
                        type="checkbox"
                        checked={confComp}
                        onChange={(e) => setConfComp(e.target.checked)}
                      />
                      Conferi todas as unidades, vínculos, valores e reservas.
                    </label>
                    <Botao
                      type="button"
                      disabled={!confComp || !refComp.trim()}
                      onClick={() =>
                        void executar(() =>
                          gravar("aprovar", {
                            cobrancaId: id,
                            unidades: decisoes(),
                            anteriorId: prevComp.anteriorId,
                            fonteConferida: prevComp.fonteConferida,
                            referenciaValidacao: refComp,
                            confirmarAprovacao: true,
                          }),
                        )
                      }
                    >
                      Aprovar composição
                    </Botao>
                  </>
                )}
              </fieldset>
            </section>
            <section className="rp-bloco">
              <h2>4. Apuração e liquidação</h2>
              {painel.apuracao.transicao ? (
                <dl className="rp-valores">
                  <div>
                    <dt>Direito anterior</dt>
                    <dd>{centavos(painel.apuracao.transicao.direitoAnteriorCentavos)}</dd>
                  </div>
                  <div>
                    <dt>Direito atual</dt>
                    <dd>{centavos(painel.apuracao.transicao.direitoAtualCentavos)}</dd>
                  </div>
                  <div>
                    <dt>Ajuste desta apuração</dt>
                    <dd>{centavos(painel.apuracao.transicao.movimentoCentavos)}</dd>
                  </div>
                </dl>
              ) : (
                <p>A apuração exige uma composição atual e conferida.</p>
              )}
              <fieldset disabled={bloqueado || !painel.apuracao.podeRegistrar}>
                <legend>Conferência da posição mensal</legend>
                <label className="mensal-check">
                  <input
                    type="checkbox"
                    checked={confApuro}
                    onChange={(e) => setConfApuro(e.target.checked)}
                  />
                  Conferi a posição anterior, a atual e o ajuste. Confirmo o registro no saldo
                  profissional.
                </label>
                <Botao
                  type="button"
                  disabled={!confApuro}
                  onClick={() =>
                    void executar(() =>
                      gravar("apurar", {
                        cobrancaId: id,
                        composicaoId: painel.apuracao.composicaoId,
                        anteriorId: painel.apuracao.ultima?.id ?? null,
                        assinaturaConferida: painel.apuracao.assinaturaConferencia,
                        confirmarApuracao: true,
                      }),
                    )
                  }
                >
                  Registrar apuração mensal
                </Botao>
              </fieldset>
              <p>
                <Link href="/financeiro/repasses/liquidacoes">
                  Conferir saldo e liquidar repasses
                </Link>
                . A apuração não inicia transferência bancária.
              </p>
            </section>
            <section className="rp-bloco">
              <h2>5. Histórico</h2>
              {(["condicoes", "composicoes", "apuracoes"] as const).map((t) => (
                <section key={t}>
                  <h3>
                    {t === "condicoes"
                      ? "Condições"
                      : t === "composicoes"
                        ? "Composições"
                        : "Apurações"}
                  </h3>
                  <Botao
                    type="button"
                    disabled={bloqueado}
                    onClick={() => void executar(() => historico(t))}
                  >
                    Consultar histórico de{" "}
                    {t === "condicoes"
                      ? "condições"
                      : t === "composicoes"
                        ? "composições"
                        : "apurações"}
                  </Botao>
                  {historicos[t]?.itens.map((r) => (
                    <details key={r.id}>
                      <summary>
                        Versão {r.versao} ·{" "}
                        {new Intl.DateTimeFormat("pt-BR", {
                          timeZone: fuso,
                          dateStyle: "short",
                          timeStyle: "short",
                        }).format(new Date(r.criadoEm))}
                      </summary>
                      <p>Registro {r.id}</p>
                      {"condicoes" in r && (
                        <p>
                          {r.condicoes.quantidade} unidades · orçamento{" "}
                          {centavos(r.condicoes.orcamento.comissaoTotalCentavos)}
                        </p>
                      )}
                      {"snapshot" in r && (
                        <p>
                          {r.snapshot.unidades.length} unidades · recebido{" "}
                          {centavos(r.snapshot.recebidoCentavos)}
                        </p>
                      )}
                      {"transicao" in r && (
                        <p>
                          Direito atual {centavos(r.transicao.direitoAtualCentavos)} · ajuste{" "}
                          {centavos(r.transicao.movimentoCentavos)}
                        </p>
                      )}
                    </details>
                  ))}
                  {historicos[t] && !historicos[t]?.itens.length && (
                    <p>Nenhum registro neste histórico.</p>
                  )}
                  {historicos[t]?.proximo && (
                    <Botao
                      type="button"
                      disabled={bloqueado}
                      onClick={() =>
                        void executar(() => historico(t, historicos[t]?.proximo ?? undefined))
                      }
                    >
                      Próxima página
                    </Botao>
                  )}
                </section>
              ))}
            </section>
          </>
        )}
      </div>
    </div>
  );
}
