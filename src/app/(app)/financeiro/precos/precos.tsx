"use client";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useSyncExternalStore, type FormEvent } from "react";
import { Dialogo } from "@/shared/ui/componentes";
import { FalhaRequisicao, mutacaoJson } from "@/shared/http/cliente";
import { interpretarCentavos, formatarCentavos } from "@/modules/financeiro/domain/precos";
import { comandoPrecoSchema } from "@/modules/financeiro/domain/comandos-precos";
import type { InicialPrecos } from "@/modules/financeiro/infrastructure/pagina";
import type { ListaPrecos, SimulacaoPreco } from "@/modules/financeiro/application/precos";
type Opcao = { id: string; nome: string; ativo: boolean };
type Opcoes = { itens: Opcao[]; proximo: string | null };
type Regra = ListaPrecos["itens"][number];
const vazio = () => ({
  profissionalId: "",
  valor: "",
  repasseTipo: "percentual" as "percentual" | "fixo",
  repasse: "",
  inicio: "",
  fim: "",
});
const assinarRelogio = (ouvinte: () => void) => {
  const id = setInterval(ouvinte, 30000);
  return () => clearInterval(id);
};
const assinar = () => () => {};
function horarioLocal(iso: string) {
  const d = new Date(iso),
    p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}
function horarioISO(s: string) {
  const d = new Date(s);
  if (!s || !Number.isFinite(d.getTime()) || horarioLocal(d.toISOString()) !== s.slice(0, 16))
    throw new Error("Informe data e horário válidos no fuso do dispositivo.");
  return d.toISOString();
}
function numeroBR(n: number) {
  return `${BigInt(n) / 100n},${String(BigInt(n) % 100n).padStart(2, "0")}`;
}
function textoRepasse(r: Regra["repasse"]) {
  return r.tipo === "fixo"
    ? `Fixo ${formatarCentavos(r.valorCentavos)}`
    : `${numeroBR(r.pontosBase)}%`;
}
async function consultar<T>(q: Record<string, string>): Promise<T> {
  const r = await fetch(`/api/financeiro/precos?${new URLSearchParams(q)}`, { cache: "no-store" }),
    j = await r.json();
  if (!r.ok)
    throw new FalhaRequisicao(j.erro ?? "Consulta indisponível.", r.status, j.codigo, j.campos);
  return j;
}
export function PainelPrecos({ inicial }: { inicial: InicialPrecos }) {
  const router = useRouter();
  const hidratado = useSyncExternalStore(
    assinar,
    () => true,
    () => false,
  );
  const agora = useSyncExternalStore(
    assinarRelogio,
    () => Math.floor(Date.now() / 30000) * 30000,
    () => Date.parse(inicial.agora),
  );
  const [servicos, setServicos] = useState<Opcoes>(inicial.servicos),
    [profissionais, setProfissionais] = useState<Opcoes>({ itens: [], proximo: null }),
    [servicoId, setServicoId] = useState("");
  const [lista, setLista] = useState<ListaPrecos | null>(null),
    [form, setForm] = useState(vazio),
    [anterior, setAnterior] = useState<Regra | null>(null),
    [sujo, setSujo] = useState(false),
    [conferido, setConferido] = useState(false);
  const [ocupado, setOcupado] = useState(false),
    [erro, setErro] = useState(""),
    [aviso, setAviso] = useState(""),
    [campos, setCampos] = useState<Record<string, string>>({}),
    [desatualizado, setDesatualizado] = useState(false);
  const [dialogo, setDialogo] = useState<"limpar" | "sair" | null>(null),
    [profSim, setProfSim] = useState(""),
    [instanteSim, setInstanteSim] = useState(""),
    [simulacao, setSimulacao] = useState<SimulacaoPreco | null>(null);
  const chave = useRef(""),
    erroRef = useRef<HTMLParagraphElement>(null),
    avisoRef = useRef<HTMLParagraphElement>(null),
    editorRef = useRef<HTMLHeadingElement>(null),
    permitirSaida = useRef(false);
  const fusoDispositivo = useSyncExternalStore(
      assinar,
      () => Intl.DateTimeFormat().resolvedOptions().timeZone,
      () => "",
    ),
    selecionado = servicos.itens.find((s) => s.id === servicoId);
  const data = (s: string) =>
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
    const sair = (e: BeforeUnloadEvent) => {
      if (!permitirSaida.current) e.preventDefault();
    };
    const link = document.getElementById("voltar-financeiro");
    const clicar = (e: MouseEvent) => {
      if (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
      e.preventDefault();
      e.stopPropagation();
      if (!ocupado) setDialogo("sair");
    };
    window.addEventListener("beforeunload", sair);
    link?.addEventListener("click", clicar, true);
    return () => {
      window.removeEventListener("beforeunload", sair);
      link?.removeEventListener("click", clicar, true);
    };
  }, [sujo, ocupado]);
  async function executar(a: () => Promise<void>) {
    if (ocupado) return;
    setOcupado(true);
    setErro("");
    setAviso("");
    try {
      await a();
    } catch (e) {
      setErro(e instanceof Error ? e.message : "Não foi possível concluir. Preserve seus campos.");
      if (e instanceof FalhaRequisicao) {
        setCampos(e.campos ?? {});
        if (e.codigo === "VERSAO") setDesatualizado(true);
      }
    } finally {
      setOcupado(false);
    }
  }
  function mudar(d: Partial<typeof form>) {
    setForm((f) => ({ ...f, ...d }));
    setSujo(true);
    setConferido(false);
    setCampos({});
    chave.current = "";
    permitirSaida.current = false;
  }
  function limpar() {
    setForm(vazio());
    setAnterior(null);
    setSujo(false);
    setConferido(false);
    setDesatualizado(false);
    setCampos({});
    chave.current = "";
  }
  async function carregarServico(id: string) {
    setServicoId(id);
    setLista(null);
    setSimulacao(null);
    setProfSim("");
    limpar();
    if (!id) {
      setProfissionais({ itens: [], proximo: null });
      return;
    }
    await executar(async () => {
      const [l, p] = await Promise.all([
        consultar<ListaPrecos>({ tipo: "lista", servicoId: id }),
        consultar<Opcoes>({ tipo: "opcoes", categoria: "profissional", servicoId: id }),
      ]);
      setLista(l);
      setProfissionais(p);
    });
  }
  async function listar(depois?: string) {
    if (!servicoId) return;
    await executar(async () => {
      const l = await consultar<ListaPrecos>({
        tipo: "lista",
        servicoId,
        ...(depois ? { depois } : {}),
      });
      setLista((atual) =>
        depois && atual ? { itens: [...atual.itens, ...l.itens], proximo: l.proximo } : l,
      );
    });
  }
  async function maisOpcoes(tipo: "servico" | "profissional") {
    const depois = tipo === "servico" ? servicos.proximo : profissionais.proximo;
    if (!depois) return;
    await executar(async () => {
      const l = await consultar<Opcoes>({
        tipo: "opcoes",
        categoria: tipo,
        depois,
        ...(tipo === "profissional" ? { servicoId } : {}),
      });
      const setter = tipo === "servico" ? setServicos : setProfissionais;
      setter((atual) => ({ itens: [...atual.itens, ...l.itens], proximo: l.proximo }));
    });
  }
  function programar(r: Regra) {
    setAnterior(r);
    setForm({
      profissionalId: r.profissionalId ?? "",
      valor: numeroBR(r.valorCentavos),
      repasseTipo: r.repasse.tipo,
      repasse: numeroBR(r.repasse.tipo === "fixo" ? r.repasse.valorCentavos : r.repasse.pontosBase),
      inicio: "",
      fim: "",
    });
    setSujo(true);
    setConferido(false);
    setDesatualizado(false);
    setErro("");
    setAviso("");
    chave.current = "";
    requestAnimationFrame(() => editorRef.current?.focus());
  }
  async function salvar(e: FormEvent) {
    e.preventDefault();
    await executar(async () => {
      if (!conferido || !servicoId) return;
      const erros: Record<string, string> = {};
      let valorCentavos = 0,
        repasseValor = 0,
        inicio = "",
        fim: string | null = null;
      try {
        valorCentavos = interpretarCentavos(form.valor);
      } catch {
        erros.valorCentavos = "Informe um valor em reais, como 150,00.";
      }
      try {
        repasseValor = interpretarCentavos(form.repasse);
        if (form.repasseTipo === "percentual" && repasseValor > 10000) throw Error();
      } catch {
        erros.repasse = "Informe o repasse em reais ou percentual entre 0 e 100.";
      }
      try {
        inicio = horarioISO(form.inicio);
      } catch {
        erros.inicioEm = "Informe início válido no fuso do dispositivo.";
      }
      if (!anterior && form.fim)
        try {
          fim = horarioISO(form.fim);
        } catch {
          erros.fimEm = "Informe fim válido no fuso do dispositivo.";
        }
      if (Object.keys(erros).length) {
        setCampos(erros);
        throw new Error("Confira os campos do preço.");
      }
      if (!chave.current) chave.current = crypto.randomUUID();
      const comum = {
        chavePedido: chave.current,
        inicioEm: inicio,
        valorCentavos,
        repasse:
          form.repasseTipo === "fixo"
            ? { tipo: "fixo", valorCentavos: repasseValor }
            : { tipo: "percentual", pontosBase: repasseValor },
      };
      const pedido = comandoPrecoSchema.safeParse(
        anterior
          ? { ...comum, acao: "substituir", anteriorId: anterior.id, versao: anterior.versao }
          : {
              ...comum,
              acao: "criar",
              servicoId,
              profissionalId: form.profissionalId || null,
              fimEm: fim,
            },
      );
      if (!pedido.success) {
        setCampos(
          Object.fromEntries(pedido.error.issues.map((i) => [i.path.join("."), i.message])),
        );
        throw new Error("Confira os valores e a vigência.");
      }
      await mutacaoJson("/api/financeiro/precos", "POST", pedido.data);
      limpar();
      setSimulacao(null);
      setAviso(
        anterior
          ? "Novo preço programado. Regra anterior e valores já aplicados preservados."
          : "Regra de preço cadastrada.",
      );
      try {
        setLista(await consultar<ListaPrecos>({ tipo: "lista", servicoId }));
      } catch {
        setErro("A regra foi salva, mas a lista não foi atualizada. Consulte as regras novamente.");
      }
    });
  }
  async function simular(e: FormEvent) {
    e.preventDefault();
    await executar(async () => {
      setSimulacao(null);
      if (!profSim) throw new Error("Selecione o profissional para simular.");
      const instante = horarioISO(instanteSim);
      setSimulacao(
        await mutacaoJson<SimulacaoPreco>("/api/financeiro/precos", "POST", {
          acao: "simular",
          servicoId,
          profissionalId: profSim,
          instante,
        }),
      );
    });
  }
  return (
    <section className="painel-precos" aria-label="Configuração de preços" aria-busy={ocupado}>
      <div className="orientacao-precos">
        <strong>Precedência dos valores</strong>
        <p>
          O preço do profissional neste serviço prevalece sobre o preço geral. Sem configuração
          vigente, não há valor automático.
        </p>
      </div>
      {erro && (
        <p className="erro-prontuario" role="alert" ref={erroRef} tabIndex={-1}>
          {erro}
        </p>
      )}
      {aviso && (
        <p className="sucesso-prontuario" role="status" ref={avisoRef} tabIndex={-1}>
          {aviso}
        </p>
      )}
      <div className="filtro-precos">
        <label htmlFor="preco-servico">Serviço</label>
        <select
          id="preco-servico"
          value={servicoId}
          disabled={!hidratado || ocupado || sujo || !!anterior}
          onChange={(e) => void carregarServico(e.target.value)}
        >
          <option value="">Selecione um serviço</option>
          {servicos.itens.map((s) => (
            <option key={s.id} value={s.id}>
              {s.nome}
              {!s.ativo ? " — inativo" : ""}
            </option>
          ))}
        </select>
        {servicos.proximo && (
          <button
            type="button"
            disabled={ocupado || sujo}
            onClick={() => void maisOpcoes("servico")}
          >
            Mais serviços
          </button>
        )}
        {!servicos.itens.length && (
          <p>Cadastre um serviço em Serviços e horários antes de configurar preços.</p>
        )}
      </div>
      {servicoId && (
        <>
          <div className="grade-precos">
            <section className="editor-precos" aria-labelledby="editor-preco-titulo">
              <h2 id="editor-preco-titulo" ref={editorRef} tabIndex={-1}>
                {anterior ? "Programar próximo preço" : "Cadastrar regra de preço"}
              </h2>
              <p>
                {anterior
                  ? `Escopo preservado: ${anterior.profissionalNome ?? "preço geral do serviço"}. A regra anterior termina quando a nova começa.`
                  : "Uma regra pode valer para todos os profissionais habilitados ou para um profissional específico."}
              </p>
              <p className="fuso-precos">
                Horários digitados em {fusoDispositivo || "fuso do dispositivo"}. Vigências exibidas
                em {inicial.fuso}.
              </p>
              <form onSubmit={salvar}>
                <fieldset disabled={ocupado || !selecionado?.ativo}>
                  <legend className="somente-leitor">Dados da regra comercial</legend>
                  {!anterior && (
                    <>
                      <label htmlFor="preco-profissional">Aplicar preço para</label>
                      <select
                        id="preco-profissional"
                        value={form.profissionalId}
                        onChange={(e) => mudar({ profissionalId: e.target.value })}
                      >
                        <option value="">Preço geral do serviço</option>
                        {profissionais.itens.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.nome}
                          </option>
                        ))}
                      </select>
                      {profissionais.proximo && (
                        <button type="button" onClick={() => void maisOpcoes("profissional")}>
                          Mais profissionais
                        </button>
                      )}
                    </>
                  )}
                  <label htmlFor="preco-valor">Preço por sessão (R$)</label>
                  <input
                    id="preco-valor"
                    inputMode="decimal"
                    value={form.valor}
                    maxLength={20}
                    onChange={(e) => mudar({ valor: e.target.value })}
                    aria-invalid={!!campos.valorCentavos}
                    aria-describedby={campos.valorCentavos ? "preco-valor-erro" : undefined}
                  />
                  {campos.valorCentavos && (
                    <p className="erro-campo-avaliacao" id="preco-valor-erro">
                      {campos.valorCentavos}
                    </p>
                  )}
                  <label htmlFor="preco-repasse-tipo">Tipo de repasse</label>
                  <select
                    id="preco-repasse-tipo"
                    value={form.repasseTipo}
                    onChange={(e) =>
                      mudar({ repasseTipo: e.target.value as typeof form.repasseTipo, repasse: "" })
                    }
                  >
                    <option value="percentual">Percentual</option>
                    <option value="fixo">Valor fixo</option>
                  </select>
                  <label htmlFor="preco-repasse">
                    {form.repasseTipo === "fixo" ? "Repasse fixo (R$)" : "Repasse percentual (%)"}
                  </label>
                  <input
                    id="preco-repasse"
                    inputMode="decimal"
                    value={form.repasse}
                    maxLength={20}
                    onChange={(e) => mudar({ repasse: e.target.value })}
                    aria-invalid={!!campos.repasse}
                    aria-describedby={
                      campos.repasse
                        ? "preco-repasse-ajuda preco-repasse-erro"
                        : "preco-repasse-ajuda"
                    }
                  />
                  <p id="preco-repasse-ajuda">
                    {form.repasseTipo === "percentual"
                      ? "Informe de 0 a 100, com até duas casas decimais."
                      : "Informe o valor em reais. O repasse fixo não pode exceder o preço da sessão."}
                  </p>
                  {campos.repasse && (
                    <p id="preco-repasse-erro" className="erro-campo-avaliacao">
                      {campos.repasse}
                    </p>
                  )}
                  <label htmlFor="preco-inicio">Início da vigência</label>
                  <input
                    id="preco-inicio"
                    type="datetime-local"
                    value={form.inicio}
                    onChange={(e) => mudar({ inicio: e.target.value })}
                    aria-invalid={!!campos.inicioEm}
                    aria-describedby={campos.inicioEm ? "preco-inicio-erro" : undefined}
                  />
                  {campos.inicioEm && (
                    <p id="preco-inicio-erro" className="erro-campo-avaliacao">
                      {campos.inicioEm}
                    </p>
                  )}
                  {!anterior && (
                    <>
                      <label htmlFor="preco-fim">Fim da vigência (opcional)</label>
                      <input
                        id="preco-fim"
                        type="datetime-local"
                        value={form.fim}
                        onChange={(e) => mudar({ fim: e.target.value })}
                        aria-invalid={!!campos.fimEm}
                        aria-describedby={campos.fimEm ? "preco-fim-erro" : undefined}
                      />
                      {campos.fimEm && (
                        <p id="preco-fim-erro" className="erro-campo-avaliacao">
                          {campos.fimEm}
                        </p>
                      )}
                    </>
                  )}
                  <p>
                    O início é inclusivo e o fim é exclusivo. Uma sucessora deve começar no futuro.
                  </p>
                  <label className="conferencia-precos">
                    <input
                      type="checkbox"
                      checked={conferido}
                      onChange={(e) => setConferido(e.target.checked)}
                    />
                    Conferi preço, repasse e vigência desta regra.
                  </label>
                  <div className="acoes-precos">
                    <button
                      type="submit"
                      className="primario-precos"
                      disabled={!conferido || desatualizado}
                    >
                      {anterior ? "Confirmar próximo preço" : "Cadastrar preço"}
                    </button>
                    <button type="button" onClick={() => (sujo ? setDialogo("limpar") : limpar())}>
                      Descartar alterações
                    </button>
                  </div>
                </fieldset>
              </form>
              {!selecionado?.ativo && (
                <p>Serviço inativo: consulte o histórico; novos preços exigem serviço ativo.</p>
              )}
              {desatualizado && (
                <p role="status">
                  Seus campos foram preservados. Consulte a lista para comparar; descarte
                  explicitamente antes de escolher outra regra.
                </p>
              )}
            </section>
            <section className="historico-precos" aria-labelledby="historico-preco-titulo">
              <div className="titulo-precos">
                <h2 id="historico-preco-titulo">Regras por vigência</h2>
                <button type="button" disabled={ocupado} onClick={() => void listar()}>
                  Consultar regras atuais
                </button>
              </div>
              {lista && !lista.itens.length && <p>Nenhuma regra cadastrada neste serviço.</p>}
              {lista && (
                <ul className="lista-regras-preco">
                  {lista.itens.map((r) => {
                    const situacao =
                      r.fimEm && Date.parse(r.fimEm) <= agora
                        ? "Encerrada"
                        : Date.parse(r.inicioEm) > agora
                          ? "Programada"
                          : "Vigente";
                    return (
                      <li key={r.id}>
                        <div className="titulo-precos">
                          <h3>{r.profissionalNome ?? "Preço geral do serviço"}</h3>
                          <span className="situacao-preco">{situacao}</span>
                        </div>
                        <p className="rotulo-valor-preco">Preço por sessão</p>
                        <p className="valor-preco">{formatarCentavos(r.valorCentavos)}</p>
                        <p>Repasse: {textoRepasse(r.repasse)}</p>
                        <p>
                          De {data(r.inicioEm)}{" "}
                          {r.fimEm ? `até ${data(r.fimEm)} (fim exclusivo)` : "sem data de fim"}.
                        </p>
                        <p className="fuso-precos">
                          Revisão {r.versao}
                          {r.anteriorId ? " · sucessora de regra anterior" : ""}
                        </p>
                        {!r.fimEm && selecionado?.ativo && (
                          <button
                            type="button"
                            disabled={ocupado || sujo}
                            onClick={() => programar(r)}
                          >
                            Programar próximo preço
                            <span className="somente-leitor">
                              {" "}
                              para {r.profissionalNome ?? "preço geral"}
                            </span>
                          </button>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
              {lista?.proximo && (
                <button
                  type="button"
                  disabled={ocupado}
                  onClick={() => void listar(lista.proximo!)}
                >
                  Regras anteriores
                </button>
              )}
            </section>
          </div>
          <section className="simulacao-precos" aria-labelledby="simulacao-preco-titulo">
            <h2 id="simulacao-preco-titulo">Simular preço aplicável</h2>
            <p>Consulta a regra vigente no instante escolhido. Não gera cobrança nem pagamento.</p>
            <form onSubmit={simular}>
              <fieldset disabled={ocupado}>
                <legend className="somente-leitor">Contexto da simulação</legend>
                <label htmlFor="preco-sim-prof">Profissional da simulação</label>
                <select
                  id="preco-sim-prof"
                  value={profSim}
                  onChange={(e) => {
                    setProfSim(e.target.value);
                    setSimulacao(null);
                  }}
                >
                  <option value="">Selecione o profissional</option>
                  {profissionais.itens.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.nome}
                    </option>
                  ))}
                </select>
                <label htmlFor="preco-sim-instante">Instante da simulação</label>
                <input
                  id="preco-sim-instante"
                  type="datetime-local"
                  value={instanteSim}
                  onChange={(e) => {
                    setInstanteSim(e.target.value);
                    setSimulacao(null);
                  }}
                />
                <button type="submit">Simular preço</button>
              </fieldset>
            </form>
            {simulacao && (
              <dl className="resultado-preco" aria-label="Resultado da simulação">
                <div>
                  <dt>Preço aplicável</dt>
                  <dd>{formatarCentavos(simulacao.snapshot.valorCentavos)}</dd>
                </div>
                <div>
                  <dt>Origem</dt>
                  <dd>
                    {simulacao.snapshot.origem === "servico"
                      ? "Preço geral do serviço"
                      : "Preço específico do profissional"}
                  </dd>
                </div>
                <div>
                  <dt>Repasse total contratual</dt>
                  <dd>
                    {formatarCentavos(simulacao.repasseTotalCentavos)} ·{" "}
                    {textoRepasse(simulacao.snapshot.repasse)}
                  </dd>
                </div>
                <div>
                  <dt>Instante consultado</dt>
                  <dd>
                    {data(simulacao.snapshot.instante)} ({inicial.fuso})
                  </dd>
                </div>
              </dl>
            )}
          </section>
        </>
      )}
      <Dialogo
        aberto={dialogo !== null}
        titulo="Descartar alterações de preço?"
        descricao="Os campos locais serão descartados. Regras já cadastradas permanecem preservadas."
        aoFechar={() => setDialogo(null)}
      >
        <button type="button" onClick={() => setDialogo(null)}>
          Continuar editando o preço
        </button>
        <button
          type="button"
          onClick={() => {
            const sair = dialogo === "sair";
            setDialogo(null);
            limpar();
            if (sair) {
              permitirSaida.current = true;
              router.push("/acesso");
            }
          }}
        >
          Descartar campos de preço
        </button>
      </Dialogo>
    </section>
  );
}
