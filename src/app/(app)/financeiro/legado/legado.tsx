"use client";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Botao, EstadoTela, Selo } from "@/shared/ui/componentes";
import { useNotificacoes } from "@/shared/ui/notificacoes/Notificacoes";
import { FalhaRequisicao } from "@/shared/http/cliente";
import { formatarCentavos } from "@/modules/financeiro/domain/precos";
import type {
  ListaLegadoFaturamento,
  ResumoLegadoFaturamento,
} from "@/modules/financeiro/application/legado-faturamento";
import type { InicialLegadoFaturamento } from "@/modules/financeiro/infrastructure/legado-faturamento-pagina";
import { ConciliacaoLegado } from "./conciliacao";
type Item = ListaLegadoFaturamento["itens"][number];
type Grupo = { base: Item; itens: Item[] };
type Filtro = { id: string; nome: string } | null;
const assinar = () => () => {};
const estados = {
  em_aberto: "Em aberto",
  parcial: "Parcial",
  pago: "Pago",
  vencido: "Vencido",
  cancelado: "Cancelado",
};
const restricoes = {
  cobranca_cancelada: "Cobrança cancelada: exige tratamento específico.",
  multiplos_itens: "Cobrança com vários itens: não atribuir uma única sessão por suposição.",
  multiplas_unidades: "Item com várias unidades: exige conciliação específica.",
};
function quantidade(n: number, singular: string, plural: string) {
  return String(n) + " " + (n === 1 ? singular : plural);
}
async function consultar<T>(q: Record<string, string>): Promise<T> {
  try {
    const r = await fetch(`/api/financeiro/legado?${new URLSearchParams(q)}`, {
        cache: "no-store",
      }),
      j = await r.json();
    if (!r.ok)
      throw new FalhaRequisicao(j.erro ?? "Não foi possível consultar o diagnóstico.", r.status);
    return j;
  } catch (e) {
    if (e instanceof FalhaRequisicao) throw e;
    throw new Error("A consulta não respondeu. Seus filtros foram preservados; tente novamente.");
  }
}
export function PainelLegado({
  inicial,
  usuarioId,
}: {
  inicial: InicialLegadoFaturamento;
  usuarioId: string;
}) {
  const { notificar } = useNotificacoes();
  const hidratado = useSyncExternalStore(
    assinar,
    () => true,
    () => false,
  );
  const [selecionado, setSelecionado] = useState<string | null>(null);
  const [dados, setDados] = useState(inicial.dados),
    [filtro, setFiltro] = useState<Filtro>(null),
    [ocupado, setOcupado] = useState(false),
    [negado, setNegado] = useState(false),
    [erro, setErro] = useState(inicial.erro),
    [aviso, setAviso] = useState(""),
    [desatualizado, setDesatualizado] = useState(false);
  const bloqueio = useRef(false),
    erroRef = useRef<HTMLParagraphElement>(null),
    foco = useRef<string | null>(null);
  useEffect(() => {
    if (erro) erroRef.current?.focus();
  }, [erro]);
  useEffect(() => {
    if (foco.current) {
      document.getElementById(foco.current)?.focus();
      foco.current = null;
    }
  }, [dados]);
  const desabilitado = !hidratado || ocupado || negado || !!selecionado;
  const civil = (d: string) => d.split("-").reverse().join("/");
  function horario(s: string) {
    const d = new Date(s);
    return Number.isFinite(d.getTime())
      ? new Intl.DateTimeFormat("pt-BR", {
          timeZone: inicial.fuso,
          dateStyle: "short",
          timeStyle: "short",
        }).format(d)
      : "Referência de preço indisponível";
  }
  async function contexto(p: Filtro) {
    const [lista, resumo] = await Promise.all([
      consultar<ListaLegadoFaturamento>({ tipo: "itens", ...(p ? { pacienteId: p.id } : {}) }),
      consultar<ResumoLegadoFaturamento>({ tipo: "resumo" }),
    ]);
    return { lista, resumo };
  }
  async function carregar(proximoFiltro: Filtro, depois?: string) {
    if (bloqueio.current || negado) return;
    bloqueio.current = true;
    setOcupado(true);
    setErro("");
    setAviso("");
    try {
      if (depois && dados) {
        let pagina: ListaLegadoFaturamento;
        try {
          pagina = await consultar({
            tipo: "itens",
            ...(proximoFiltro ? { pacienteId: proximoFiltro.id } : {}),
            depois,
          });
        } catch (e) {
          if (!(e instanceof FalhaRequisicao) || e.status !== 403) throw e;
          const atual = await contexto(proximoFiltro);
          foco.current = "itens-legado";
          setDados(atual);
          setFiltro(proximoFiltro);
          setDesatualizado(false);
          setAviso("A lista mudou. A primeira página foi recarregada com as permissões atuais.");
          return;
        }
        const mudou = pagina.itens.some((i) => {
          const antigo = dados.lista.itens.find((a) => a.cobrancaId === i.cobrancaId);
          return antigo && JSON.stringify(antigo.cobranca) !== JSON.stringify(i.cobranca);
        });
        if (mudou) {
          const atual = await contexto(proximoFiltro);
          foco.current = "itens-legado";
          setDados(atual);
          setDesatualizado(false);
          setAviso("Os valores mudaram durante a paginação. A primeira página foi recarregada.");
          return;
        }
        const ids = new Set(dados.lista.itens.map((i) => i.itemId)),
          novos = pagina.itens.filter((i) => !ids.has(i.itemId));
        foco.current = novos.length ? `legado-item-${novos[0].itemId}` : "itens-legado";
        setDados({ ...dados, lista: { ...pagina, itens: [...dados.lista.itens, ...novos] } });
        setAviso(
          quantidade(novos.length, "item adicional carregado", "itens adicionais carregados") + ".",
        );
      } else {
        const atual = await contexto(proximoFiltro);
        foco.current = "itens-legado";
        setDados(atual);
        setFiltro(proximoFiltro);
        notificar("Diagnóstico atualizado. A consulta não autoriza ativação da política.", "aviso");
      }
      setDesatualizado(false);
    } catch (e) {
      setErro(e instanceof Error ? e.message : "Não foi possível consultar. Tente novamente.");
      setDesatualizado(true);
      if (e instanceof FalhaRequisicao && [401, 403].includes(e.status)) {
        setDados(null);
        setFiltro(null);
        setNegado(true);
      }
    } finally {
      bloqueio.current = false;
      setOcupado(false);
    }
  }
  const grupos = new Map<string, Grupo>();
  for (const i of dados?.lista.itens ?? []) {
    const g = grupos.get(i.cobrancaId);
    if (g) g.itens.push(i);
    else grupos.set(i.cobrancaId, { base: i, itens: [i] });
  }
  return (
    <div className="painel-legado">
      <div className="estado-legado" aria-live="polite">
        {ocupado ? "Consultando diagnóstico…" : aviso}
      </div>
      {erro && (
        <p role="alert" tabIndex={-1} ref={erroRef} className="erro-prontuario">
          {erro}
        </p>
      )}
      {selecionado && (
        <ConciliacaoLegado
          key={selecionado}
          itemId={selecionado}
          usuarioId={usuarioId}
          aoNegar={() => {
            setNegado(true);
            setDados(null);
            setFiltro(null);
          }}
          aoRestabelecer={() => setNegado(false)}
          aoConcluir={() => carregar(filtro)}
          aoFechar={() => {
            const anterior = selecionado;
            setSelecionado(null);
            requestAnimationFrame(() => {
              (
                document.getElementById(`conciliar-${anterior}`) ??
                document.getElementById("itens-legado")
              )?.focus();
            });
          }}
        />
      )}
      {negado ? (
        <EstadoTela
          tipo="negado"
          titulo="Acesso ao diagnóstico indisponível"
          descricao="O conteúdo foi removido desta tela. Restabeleça seu acesso administrativo e abra novamente a página."
        />
      ) : (
        <>
          <div className="acoes-legado">
            <Botao disabled={desabilitado} onClick={() => void carregar(filtro)}>
              {dados ? "Atualizar diagnóstico" : "Carregar diagnóstico"}
            </Botao>
            {desatualizado && dados && (
              <p>Exibindo a consulta anterior. Atualize para reconferir os dados.</p>
            )}
          </div>
          {dados && (
            <>
              <section className="legado-resumo" aria-labelledby="resumo-legado">
                <div className="legado-titulo">
                  <h2 id="resumo-legado">Resumo global da clínica</h2>
                  <Selo>
                    {dados.resumo.politicaAtiva
                      ? "Proteção global ativa"
                      : "Proteção global desativada"}
                  </Selo>
                </div>
                <dl className="indicadores-legado">
                  <div>
                    <dt>Itens sem origem</dt>
                    <dd>{dados.resumo.itensSemOrigem.toLocaleString("pt-BR")}</dd>
                  </div>
                  <div>
                    <dt>Cobranças sem itens</dt>
                    <dd>{dados.resumo.cobrancasSemItens.toLocaleString("pt-BR")}</dd>
                  </div>
                  <div>
                    <dt>Sobreposição de coberturas</dt>
                    <dd>{dados.resumo.conflitoCoberturas ? "Detectada" : "Não detectada"}</dd>
                  </div>
                </dl>
                <p>
                  {dados.resumo.semPendenciasDetectadas
                    ? "Nenhuma pendência técnica detectada nesta consulta."
                    : "Há pendências financeiras que exigem conferência."}
                </p>
                {dados.resumo.cobrancasSemItens > 0 && (
                  <p>
                    Cobranças sem itens não aparecem na lista de itens abaixo e exigem conferência
                    específica.
                  </p>
                )}
                {dados.resumo.conflitoCoberturas && (
                  <p>
                    Foi detectada sobreposição entre modalidades de cobertura. A lista de itens sem
                    origem não resolve essa condição.
                  </p>
                )}
                <p className="legado-limite">
                  Este resumo abrange toda a clínica, mesmo com filtro de paciente. A consulta não
                  autoriza ativar a política nem modifica cobranças.
                </p>
              </section>
              <section
                aria-labelledby="itens-legado"
                aria-busy={ocupado}
                className="legado-resultados"
              >
                <h2 id="itens-legado" tabIndex={-1}>
                  Itens sem origem identificada
                </h2>
                <p className="ajuda-legado">
                  Saldo, recebimentos e desconto são da cobrança inteira. Não some esses valores
                  novamente pelos itens e não faça rateio por suposição.
                </p>
                {filtro && (
                  <div className="filtro-legado">
                    <p>
                      <strong>Paciente na consulta:</strong> {filtro.nome}
                    </p>
                    <Botao
                      aparencia="secundario"
                      disabled={desabilitado}
                      onClick={() => void carregar(null)}
                    >
                      Ver todos os pacientes
                    </Botao>
                  </div>
                )}
                <p className="ajuda-legado">
                  Consulta de {civil(dados.lista.dataReferencia)} · Horários em {inicial.fuso}.
                  Atualize para reconferir mudanças posteriores.
                </p>
                {!dados.lista.itens.length ? (
                  <p className="legado-vazio">
                    Nenhum item sem origem nesta consulta. Página ou filtro vazio não certifica o
                    legado nem libera a ativação.
                  </p>
                ) : (
                  <>
                    <p>
                      {quantidade(dados.lista.itens.length, "item exibido", "itens exibidos")} em{" "}
                      {quantidade(grupos.size, "cobrança", "cobranças")}.
                    </p>
                    <div className="cobrancas-legado">
                      {[...grupos.entries()].map(([id, { base, itens }]) => (
                        <article
                          className="cobranca-legado"
                          key={id}
                          aria-labelledby={`legado-cobranca-${id}`}
                        >
                          <header className="legado-titulo">
                            <div>
                              <h3 id={`legado-cobranca-${id}`}>{base.pacienteNome}</h3>
                              <p className="ajuda-legado">Referência abreviada: {id.slice(-8)}</p>
                            </div>
                            <Selo
                              tom={
                                base.cobranca.estado === "vencido"
                                  ? "perigo"
                                  : base.cobranca.estado === "pago"
                                    ? "sucesso"
                                    : "neutro"
                              }
                            >
                              {estados[base.cobranca.estado]}
                            </Selo>
                          </header>
                          {!filtro && (
                            <Botao
                              aparencia="secundario"
                              disabled={desabilitado}
                              onClick={() =>
                                void carregar({ id: base.pacienteId, nome: base.pacienteNome })
                              }
                            >
                              Ver itens de {base.pacienteNome}
                            </Botao>
                          )}
                          <p>Vencimento: {civil(base.cobranca.vencimento)}</p>
                          <p className="rotulo-valores-legado">Valores da cobrança inteira</p>
                          <dl className="valores-legado">
                            {(
                              [
                                ["Bruto", base.cobranca.brutoCentavos],
                                ["Desconto", base.cobranca.descontoCentavos],
                                ["Líquido", base.cobranca.liquidoCentavos],
                                ["Recebido", base.cobranca.recebidoCentavos],
                                ["Saldo da cobrança", base.cobranca.saldoCentavos],
                              ] as const
                            ).map(([nome, valor]) => (
                              <div key={nome}>
                                <dt>{nome}</dt>
                                <dd>{formatarCentavos(valor)}</dd>
                              </div>
                            ))}
                          </dl>
                          <p className="ajuda-legado">
                            {quantidade(
                              itens.length,
                              "item sem origem exibido",
                              "itens sem origem exibidos",
                            )}
                            . Total da cobrança: {quantidade(base.totalItens, "item", "itens")}.
                          </p>
                          {base.restricoes.some((r) => r !== "multiplas_unidades") && (
                            <ul className="restricoes-legado restricoes-cobranca">
                              {base.restricoes
                                .filter((r) => r !== "multiplas_unidades")
                                .map((r) => (
                                  <li key={r}>{restricoes[r]}</li>
                                ))}
                            </ul>
                          )}
                          <ul className="itens-legado">
                            {itens.map((i) => (
                              <li key={i.itemId}>
                                <h4 id={`legado-item-${i.itemId}`} tabIndex={-1}>
                                  {i.servicoNome}
                                </h4>
                                <p>{i.profissionalNome}</p>
                                <p>
                                  Quantidade: {i.quantidade} · Valor do item:{" "}
                                  <strong>{formatarCentavos(i.valorItemCentavos)}</strong>
                                </p>
                                <p className="ajuda-legado">
                                  Referência do preço: {horario(i.instante)}. Esse instante não
                                  identifica uma sessão.
                                </p>
                                {i.restricoes.includes("multiplas_unidades") ? (
                                  <ul className="restricoes-legado">
                                    {i.restricoes
                                      .filter((r) => r === "multiplas_unidades")
                                      .map((r) => (
                                        <li key={r}>{restricoes[r]}</li>
                                      ))}
                                  </ul>
                                ) : (
                                  <p className="ajuda-legado">Origem não identificada.</p>
                                )}
                                {i.estrutura === "item_individual" && (
                                  <Botao
                                    id={`conciliar-${i.itemId}`}
                                    aparencia="secundario"
                                    disabled={desabilitado || desatualizado}
                                    onClick={() => setSelecionado(i.itemId)}
                                  >
                                    Conciliar este item
                                  </Botao>
                                )}
                              </li>
                            ))}
                          </ul>
                        </article>
                      ))}
                    </div>
                  </>
                )}
                {dados.lista.proximo && (
                  <Botao
                    aparencia="secundario"
                    disabled={desabilitado}
                    onClick={() => void carregar(filtro, dados.lista.proximo!)}
                  >
                    Carregar mais itens
                  </Botao>
                )}
              </section>
            </>
          )}
        </>
      )}
    </div>
  );
}
