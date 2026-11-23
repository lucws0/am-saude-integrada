"use client";
import { useRef, useState } from "react";
import { Botao } from "@/shared/ui/componentes";
import { FalhaRequisicao, mutacaoJson } from "@/shared/http/cliente";
import type { criarGestaoComposicoesPacotes } from "@/modules/financeiro/application/repasses/composicoes-pacotes";
import type { criarGestaoApuracoesPacotes } from "@/modules/financeiro/application/repasses/apuracoes-pacotes";
type Composicoes = ReturnType<typeof criarGestaoComposicoesPacotes>;
type Apuracoes = ReturnType<typeof criarGestaoApuracoesPacotes>;
type Conferencia = Awaited<ReturnType<Composicoes["conferir"]>>;
type Simulacao = Awaited<ReturnType<Composicoes["simular"]>>;
type Apuracao = Awaited<ReturnType<Apuracoes["conferir"]>>;
type HistoricoC = Awaited<ReturnType<Composicoes["historico"]>>;
type HistoricoA = Awaited<ReturnType<Apuracoes["historico"]>>;
type Slot = { ordem: number; vinculoId: string | null; elegivel: boolean };
const composicoes = "/api/financeiro/repasses/composicoes-pacotes";
const apuracoes = "/api/financeiro/repasses/apuracoes-pacotes";
const moeda = (v: number) =>
  (v / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
async function get<T>(
  api: string,
  cobrancaId: string,
  tipo = "conferencia",
  depois?: number,
): Promise<T> {
  const qs = new URLSearchParams({ cobrancaId, tipo });
  if (depois) qs.set("depois", String(depois));
  const r = await fetch(`${api}?${qs}`, { cache: "no-store" });
  const dados = await r.json();
  if (!r.ok) throw new FalhaRequisicao(dados.erro ?? "Consulta indisponível.", r.status);
  return dados;
}
const rotulos: Record<string, string> = {
  fonte: "Fonte do pacote",
  politica: "Política",
  restricoes: "Restrições",
  unidades: "Slots",
  vinculos: "Vínculos disponíveis",
  ultima: "Último registro",
  snapshot: "Composição registrada",
  transicao: "Posição apurada",
  comparacao: "Comparação com composição anterior",
  referenciaId: "ID do vínculo",
  referenciaValidacao: "Referência da validação",
  profissionalId: "Profissional",
  sessaoId: "Sessão",
  vinculoId: "Vínculo",
  elegivel: "Elegível",
  id: "Identificador",
  cobrancaId: "ID da cobrança",
  pacoteId: "ID do pacote",
  politicaId: "ID da política",
  composicaoId: "ID da composição",
  anteriorId: "ID do registro anterior",
  unidadeId: "ID do slot",
  itemCobrancaId: "ID do item da cobrança",
  snapshotId: "ID do preço da venda",
  snapshotPrecoId: "ID do preço da venda",
  profissionalContratadoId: "ID do profissional contratado",
  servicoId: "ID do serviço",
  versao: "Versão",
  versaoPolitica: "Versão da política",
  versaoSessao: "Versão da sessão",
  versaoOrigem: "Versão da sessão no vínculo",
  criadoEm: "Registrado em",
  ordem: "Ordem do slot",
  modalidade: "Modalidade",
  quantidade: "Quantidade de slots do pacote",
  quantidadeSemConsumo: "Unidades ainda não consumidas",
  iniciaEm: "Início da validade",
  validadeAte: "Válido até",
  cancelada: "Cobrança cancelada",
  composicaoAprovada: "Composição aprovada para as fontes atuais",
  snapshotConferido: "Preço da venda conferido",
  contextoConferido: "Vínculo conferido com a sessão",
  vinculosCompletos: "Lista de vínculos completa",
  regraComissaoVenda: "Regra de comissão da venda",
  tipo: "Tipo de comissão",
  percentual: "Percentual de comissão",
  pontosBase: "Comissão em pontos-base (100 pontos-base = 1%)",
  valorCentavos: "Valor",
  valorUnitarioCentavos: "Valor por unidade na venda",
  brutoCentavos: "Valor bruto da cobrança",
  descontoCentavos: "Desconto da cobrança",
  liquidoCentavos: "Valor líquido da cobrança",
  recebidoCentavos: "Valor recebido",
  baseTotalCentavos: "Base total da composição",
  comissaoTotalCentavos: "Comissão total da composição",
  baseCentavos: "Base do slot",
  comissaoCentavos: "Comissão do slot",
  recebidoAnteriorCentavos: "Valor recebido na posição anterior",
  recebidoAtualCentavos: "Valor recebido na posição atual",
  direitoAnteriorCentavos: "Direito acumulado anterior",
  direitoAtualCentavos: "Direito acumulado atual",
  movimentoCentavos: "Ajuste no saldo profissional",
  profissionais: "Posições por profissional",
  saldo: "Unidades do pacote",
  disponiveis: "Unidades disponíveis",
  reservadas: "Unidades reservadas",
  consumidas: "Unidades consumidas",
  movimento: "Movimento do vínculo",
  status: "Situação da sessão",
  podeRegistrar: "Apuração disponível para registro",
  restricao: "Restrição à apuração",
};
// Metadados de transporte, assinatura e implementação continuam no contrato,
// mas não participam da apresentação de conferência (inclusive nos históricos).
const camposTecnicos = new Set([
  "clinicaId",
  "fonteHash",
  "fonteConferida",
  "assinaturaConferida",
  "assinaturaConferencia",
  "assinatura",
  "integracaoOperacional",
  "integracaoLiquidacao",
  "formato",
  "metodoRateio",
  "sequenciaRazao",
  "sequencia",
  "chavePedido",
  "pedidoHash",
  "reutilizado",
]);
const valoresLegiveis: Record<string, string> = {
  pacote: "Pacote",
  reserva: "Reserva",
  consumo: "Consumo",
  fixo: "Comissão fixa",
  percentual: "Comissão percentual",
  cobranca_cancelada: "Cobrança cancelada",
  estrutura_nao_suportada: "Estrutura da cobrança incompatível com este rateio",
  totais_incompativeis: "Totais da cobrança incompatíveis",
  desconto_requer_composicao: "Desconto exige composição específica",
  politica_ausente: "Política de rateio não cadastrada",
  snapshot_incompativel: "Preço da venda incompatível com o pacote",
  vinculos_incompletos: "Lista de vínculos incompleta",
  sessao_requer_conferencia: "Há sessão que exige conferência",
  composicao_ausente_ou_desatualizada:
    "Composição ausente ou desatualizada; confira e aprove a composição",
  limite_versao: "Limite de versões atingido; solicite tratamento administrativo",
};
function rotulo(k: string) {
  return (
    rotulos[k] ??
    valoresLegiveis[k] ??
    k
      .replace(/([A-Z])/g, " $1")
      .replace(/^./, (v) => v.toUpperCase())
      .replaceAll("_", " ")
  );
}
/** Exibe exclusivamente valores devolvidos pelo serviço, sem recalcular direitos. */
function Dados({ valor }: { valor: unknown }) {
  if (valor === null || valor === undefined) return <span>Não informado</span>;
  if (typeof valor === "boolean") return <span>{valor ? "Sim" : "Não"}</span>;
  if (Array.isArray(valor))
    return valor.length ? (
      <ol className="pc-dados-lista">
        {valor.map((v, i) => (
          <li key={i}>
            <Dados valor={v} />
          </li>
        ))}
      </ol>
    ) : (
      <span>Nenhum item</span>
    );
  if (typeof valor === "object")
    return (
      <dl className="pc-dados">
        {Object.entries(valor)
          .filter(([k]) => !camposTecnicos.has(k))
          .map(([k, v]) => (
            <div key={k}>
              <dt>{rotulo(k)}</dt>
              <dd>
                {k.endsWith("Centavos") && typeof v === "number" ? moeda(v) : <Dados valor={v} />}
              </dd>
            </div>
          ))}
      </dl>
    );
  return <span>{valoresLegiveis[String(valor)] ?? String(valor)}</span>;
}
export function PainelPacotes({ usuarioId, admin }: { usuarioId: string; admin: boolean }) {
  const [entrada, setEntrada] = useState(""),
    [id, setId] = useState("");
  const [conferencia, setConferencia] = useState<Conferencia | null>(null),
    [simulacao, setSimulacao] = useState<Simulacao | null>(null),
    [apuracao, setApuracao] = useState<Apuracao | null>(null);
  const [hc, setHc] = useState<HistoricoC | null>(null),
    [ha, setHa] = useState<HistoricoA | null>(null);
  const [slots, setSlots] = useState<Slot[]>([]),
    [referencia, setReferencia] = useState("");
  const [confirmaC, setConfirmaC] = useState(false),
    [confirmaA, setConfirmaA] = useState(false);
  const [ocupado, setOcupado] = useState(false),
    [erro, setErro] = useState(""),
    [aviso, setAviso] = useState("");
  const trava = useRef(false),
    pedidoC = useRef<Record<string, unknown> | null>(null),
    pedidoA = useRef<Record<string, unknown> | null>(null);
  const [pendenteC, setPendenteC] = useState(false),
    [pendenteA, setPendenteA] = useState(false);
  async function conta() {
    const r = await fetch("/api/sessao", { cache: "no-store" });
    if (!r.ok) throw new FalhaRequisicao("Entre novamente para continuar.", r.status);
    const j = await r.json();
    if (j.usuario?.id !== usuarioId)
      throw new FalhaRequisicao("A conta mudou. Recarregue a página.", 403);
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
      if (e instanceof FalhaRequisicao && [400, 409, 413, 415].includes(e.status)) {
        pedidoC.current = null;
        pedidoA.current = null;
        setPendenteC(false);
        setPendenteA(false);
        setSimulacao(null);
        setConfirmaC(false);
        setConfirmaA(false);
      }
      if (e instanceof FalhaRequisicao && [401, 403].includes(e.status)) {
        setConferencia(null);
        setSimulacao(null);
        setApuracao(null);
        setHc(null);
        setHa(null);
      }
      setErro(
        e instanceof FalhaRequisicao
          ? e.message
          : "Não foi possível concluir. Tente novamente; pedidos enviados serão preservados.",
      );
    } finally {
      trava.current = false;
      setOcupado(false);
    }
  }
  async function carregar(cobrancaId: string) {
    const [c, a, h1, h2] = await Promise.all([
      get<Conferencia>(composicoes, cobrancaId),
      get<Apuracao>(apuracoes, cobrancaId),
      get<HistoricoC>(composicoes, cobrancaId, "historico"),
      get<HistoricoA>(apuracoes, cobrancaId, "historico"),
    ]);
    await conta();
    setId(cobrancaId);
    setConferencia(c);
    setApuracao(a);
    setHc(h1);
    setHa(h2);
    setSimulacao(null);
    setConfirmaC(false);
    setConfirmaA(false);
    // Sem composição anterior, nenhum vínculo ou critério é escolhido implicitamente.
    setSlots(
      c.ultima?.snapshot.unidades.map((u) => ({
        ordem: u.ordem,
        vinculoId: u.vinculoId,
        elegivel: u.elegivel,
      })) ?? [],
    );
  }
  function mudarSlots(novos: Slot[]) {
    setSlots(novos);
    setSimulacao(null);
    setConfirmaC(false);
  }
  async function aprovar() {
    if (!simulacao || !confirmaC) return;
    pedidoC.current ??= {
      usuarioEsperadoId: usuarioId,
      acao: "aprovar",
      cobrancaId: id,
      unidades: slots,
      anteriorId: simulacao.anteriorId,
      fonteConferida: simulacao.fonteConferida,
      referenciaValidacao: referencia,
      confirmarAprovacao: true,
      chavePedido: crypto.randomUUID(),
    };
    setPendenteC(true);
    await mutacaoJson(composicoes, "POST", pedidoC.current);
    pedidoC.current = null;
    setPendenteC(false);
    setSimulacao(null);
    setConfirmaC(false);
    await carregar(id);
    setAviso("Composição aprovada. Confira a apuração abaixo antes de registrar o saldo.");
  }
  async function registrar() {
    if (!apuracao || !confirmaA) return;
    pedidoA.current ??= {
      usuarioEsperadoId: usuarioId,
      acao: "registrar",
      cobrancaId: id,
      composicaoId: apuracao.composicaoId,
      anteriorId: apuracao.ultima?.id ?? null,
      assinaturaConferida: apuracao.assinaturaConferencia,
      confirmarApuracao: true,
      chavePedido: crypto.randomUUID(),
    };
    setPendenteA(true);
    await mutacaoJson(apuracoes, "POST", pedidoA.current);
    pedidoA.current = null;
    setPendenteA(false);
    setConfirmaA(false);
    await carregar(id);
    setAviso(
      "Apuração registrada no saldo profissional. Consulte a liquidação de repasses para a próxima etapa.",
    );
  }
  const pendente = pendenteC || pendenteA;
  const fonte = conferencia?.fontes.fonte;
  const vinculos = fonte?.modalidade === "pacote" ? fonte.vinculos : null;
  const bloqueada =
    !conferencia ||
    conferencia.fontes.modalidade !== "pacote" ||
    conferencia.fontes.restricoes.length > 0 ||
    !conferencia.fontes.politica;
  return (
    <div className="painel-repasses pc-painel" aria-busy={ocupado}>
      <p>
        {admin
          ? "Perfil administrativo: aprovação e apuração disponíveis após conferência."
          : "Perfil financeiro: consulte a composição em modo de leitura e registre a apuração após conferência e confirmação. A aprovação de composições exige administrador."}
      </p>
      <form
        className="rp-bloco"
        onSubmit={(e) => {
          e.preventDefault();
          void executar(() => carregar(entrada.trim()));
        }}
      >
        <label htmlFor="pc-cobranca">ID da cobrança (UUID)</label>
        <input
          id="pc-cobranca"
          required
          value={entrada}
          disabled={ocupado || pendente}
          onChange={(e) => setEntrada(e.target.value)}
          autoComplete="off"
        />
        <Botao type="submit" disabled={ocupado || pendente}>
          Conferir cobrança
        </Botao>
      </form>
      {ocupado && <p role="status">Consultando os dados do pacote…</p>}
      {erro && (
        <p role="alert" className="pc-alerta">
          {erro}
        </p>
      )}
      {aviso && <p role="status">{aviso}</p>}
      {!conferencia && <p>Informe a cobrança do pacote para começar a conferência.</p>}
      {conferencia && (
        <>
          <section className="rp-bloco">
            <h2>1. Fontes e política</h2>
            <p>Cobrança conferida: {id}</p>
            <p>
              {bloqueada
                ? "Composição bloqueada. Confira as restrições nas fontes."
                : "Fontes disponíveis. A elegibilidade de cada slot exige decisão explícita."}
            </p>
            <Dados valor={conferencia.fontes} />
          </section>
          <section className="rp-bloco">
            <h2>2. Composição dos slots</h2>
            <p>
              Cada ordem, vínculo e elegibilidade é uma declaração administrativa. A composição
              aprovada fica no histórico; a apuração é confirmada separadamente.
            </p>
            {conferencia.ultima ? (
              <details>
                <summary>Última composição aprovada</summary>
                <Dados valor={conferencia.ultima} />
              </details>
            ) : (
              <p>Nenhuma composição aprovada.</p>
            )}
            {admin && (
              <fieldset disabled={ocupado || pendente || !!bloqueada}>
                <legend>Decisões explícitas</legend>
                <p>
                  Quantidade na fonte:{" "}
                  {fonte?.modalidade === "pacote" ? fonte.quantidade : "Indisponível"}. Adicione e
                  confira todos os slots; nenhum vínculo será escolhido automaticamente.
                </p>
                {slots.map((u, i) => (
                  <div className="pc-slot" key={i}>
                    <label>
                      Ordem
                      <input
                        type="number"
                        min={1}
                        max={500}
                        required
                        value={u.ordem}
                        onChange={(e) =>
                          mudarSlots(
                            slots.map((s, j) =>
                              j === i ? { ...s, ordem: Number(e.target.value) } : s,
                            ),
                          )
                        }
                      />
                    </label>
                    <label>
                      Vínculo
                      <select
                        value={u.vinculoId ?? ""}
                        onChange={(e) =>
                          mudarSlots(
                            slots.map((s, j) =>
                              j === i
                                ? { ...s, vinculoId: e.target.value || null, elegivel: false }
                                : s,
                            ),
                          )
                        }
                      >
                        <option value="">Sem vínculo</option>
                        {u.vinculoId && !vinculos?.some((v) => v.referenciaId === u.vinculoId) && (
                          <option value={u.vinculoId}>{u.vinculoId} · vínculo anterior</option>
                        )}
                        {vinculos?.map((v) => (
                          <option key={v.referenciaId} value={v.referenciaId}>
                            {v.referenciaId} · {v.movimento} · {v.status ?? "Sem status"}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="pc-check">
                      <input
                        type="checkbox"
                        checked={u.elegivel}
                        disabled={!u.vinculoId}
                        onChange={(e) =>
                          mudarSlots(
                            slots.map((s, j) =>
                              j === i ? { ...s, elegivel: e.target.checked } : s,
                            ),
                          )
                        }
                      />
                      Elegível
                    </label>
                    <Botao
                      type="button"
                      onClick={() => mudarSlots(slots.filter((_, j) => i !== j))}
                    >
                      Remover slot {i + 1}
                    </Botao>
                  </div>
                ))}
                <div className="pc-acoes">
                  <Botao
                    type="button"
                    disabled={slots.length >= 500}
                    onClick={() =>
                      mudarSlots([
                        ...slots,
                        { ordem: slots.length + 1, vinculoId: null, elegivel: false },
                      ])
                    }
                  >
                    Adicionar slot
                  </Botao>
                  <Botao
                    type="button"
                    disabled={!slots.length}
                    onClick={() =>
                      void executar(async () => {
                        setSimulacao(null);
                        setConfirmaC(false);
                        const s = await mutacaoJson<Simulacao>(composicoes, "POST", {
                          usuarioEsperadoId: usuarioId,
                          acao: "simular",
                          cobrancaId: id,
                          unidades: slots,
                        });
                        await conta();
                        setSimulacao(s);
                      })
                    }
                  >
                    Simular composição
                  </Botao>
                </div>
              </fieldset>
            )}
            {simulacao && (
              <div className="rp-revisao">
                <h3>Conferência antes da aprovação</h3>
                <Dados valor={simulacao} />
                <fieldset disabled={ocupado || pendente}>
                  <legend>Validação administrativa</legend>
                  <label>
                    Referência da validação
                    <input
                      required
                      maxLength={160}
                      value={referencia}
                      onChange={(e) => {
                        setReferencia(e.target.value);
                        setConfirmaC(false);
                      }}
                    />
                  </label>
                  <label className="pc-check">
                    <input
                      type="checkbox"
                      checked={confirmaC}
                      onChange={(e) => setConfirmaC(e.target.checked)}
                    />
                    Conferi fontes, política, slots, elegibilidade e valores desta simulação.
                  </label>
                </fieldset>
                <Botao
                  type="button"
                  disabled={ocupado || !confirmaC || !referencia.trim() || pendenteA}
                  onClick={() => void executar(aprovar)}
                >
                  {pendenteC ? "Reenviar a mesma aprovação" : "Aprovar composição"}
                </Botao>
              </div>
            )}
          </section>
          <section className="rp-bloco">
            <h2>3. Simulação e conferência da apuração</h2>
            <p>
              Confira abaixo os direitos acumulados e os ajustes por profissional. Confirmar a
              apuração registra a posição que alimenta o saldo profissional do pacote.
            </p>
            {apuracao && (
              <>
                <p>
                  {apuracao.restricao
                    ? `Restrição: ${rotulo(apuracao.restricao)}`
                    : apuracao.podeRegistrar
                      ? "Apuração disponível para confirmação."
                      : "Composição já apurada ou sem alteração disponível."}
                </p>
                <Dados valor={apuracao} />
              </>
            )}
            <>
              <Botao
                type="button"
                disabled={ocupado || pendente}
                onClick={() =>
                  void executar(async () => {
                    setConfirmaA(false);
                    const a = await get<Apuracao>(apuracoes, id);
                    await conta();
                    setApuracao(a);
                  })
                }
              >
                Simular / conferir apuração atual
              </Botao>
              <label className="pc-check">
                <input
                  type="checkbox"
                  disabled={ocupado || pendente || !apuracao?.podeRegistrar}
                  checked={confirmaA}
                  onChange={(e) => setConfirmaA(e.target.checked)}
                />
                Conferi a composição, a posição anterior e os movimentos; confirmo o registro no
                saldo profissional.
              </label>
              <Botao
                type="button"
                disabled={ocupado || !confirmaA || !apuracao?.podeRegistrar || pendenteC}
                onClick={() => void executar(registrar)}
              >
                {pendenteA ? "Reenviar a mesma apuração" : "Confirmar apuração do pacote"}
              </Botao>
            </>
          </section>
          <section className="rp-bloco">
            <h2>4. Histórico</h2>
            <h3>Composições</h3>
            {hc?.itens.length ? (
              hc.itens.map((item) => (
                <details key={item.id}>
                  <summary>
                    Versão {item.versao} · {item.criadoEm}
                  </summary>
                  <Dados valor={item} />
                </details>
              ))
            ) : (
              <p>Nenhuma composição registrada.</p>
            )}
            {hc?.proximo && (
              <Botao
                type="button"
                disabled={ocupado || pendente}
                onClick={() =>
                  void executar(async () => {
                    const h = await get<HistoricoC>(composicoes, id, "historico", hc.proximo!);
                    await conta();
                    setHc({ itens: [...hc.itens, ...h.itens], proximo: h.proximo });
                  })
                }
              >
                Carregar composições anteriores
              </Botao>
            )}
            <h3>Apurações</h3>
            {ha?.itens.length ? (
              ha.itens.map((item) => (
                <details key={item.id}>
                  <summary>
                    Versão {item.versao} · {item.criadoEm}
                  </summary>
                  <Dados valor={item} />
                </details>
              ))
            ) : (
              <p>Nenhuma apuração registrada.</p>
            )}
            {ha?.proximo && (
              <Botao
                type="button"
                disabled={ocupado || pendente}
                onClick={() =>
                  void executar(async () => {
                    const h = await get<HistoricoA>(apuracoes, id, "historico", ha.proximo!);
                    await conta();
                    setHa({ itens: [...ha.itens, ...h.itens], proximo: h.proximo });
                  })
                }
              >
                Carregar apurações anteriores
              </Botao>
            )}
          </section>
        </>
      )}
    </div>
  );
}
