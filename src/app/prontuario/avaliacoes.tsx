"use client";
import { DocumentosDoRegistro } from "./documentos";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { mutacaoJson, FalhaRequisicao } from "@/shared/http/cliente";
import { Dialogo } from "@/shared/ui/componentes";
import {
  avaliacaoSchema,
  avaliacaoFinalSchema,
  type AvaliacaoFisioterapeutica,
  adendoAvaliacaoSchema,
} from "@/modules/prontuario/domain/fisioterapia/avaliacao";
import type { AvaliacaoLida, ListaAvaliacoes } from "@/modules/prontuario/application/avaliacoes";
import { ResumoAcompanhamento } from "./resumo-acompanhamento";
const vazia = (): AvaliacaoFisioterapeutica => ({
  formato: 1,
  queixaPrincipal: "",
  historia: "",
  avaliacaoFuncional: "",
  objetivos: "",
  eva: null,
});
const rotulos = {
  queixaPrincipal: "Queixa principal",
  historia: "História clínica",
  avaliacaoFuncional: "Avaliação funcional",
  objetivos: "Objetivos do tratamento",
};
async function consultar<T>(params: Record<string, string>): Promise<T> {
  const r = await fetch(`/api/prontuario/fisioterapia?${new URLSearchParams(params)}`, {
    cache: "no-store",
  });
  const d = await r.json();
  if (!r.ok) throw new FalhaRequisicao(d.erro ?? "Consulta indisponível.", r.status);
  return d;
}
function Resumo({ conteudo }: { conteudo: AvaliacaoLida["conteudo"] }) {
  if ("texto" in conteudo) return <p className="texto-clinico">{conteudo.texto}</p>;
  if (!("queixaPrincipal" in conteudo)) return <ResumoAcompanhamento conteudo={conteudo} />;
  return (
    <dl className="resumo-avaliacao">
      {(Object.keys(rotulos) as (keyof typeof rotulos)[]).map((k) => (
        <div key={k}>
          <dt>{rotulos[k]}</dt>
          <dd>{conteudo[k] || "Pendente de preenchimento"}</dd>
        </div>
      ))}
      <div>
        <dt>Escala de dor (EVA)</dt>
        <dd>
          {conteudo.eva === null
            ? "Pendente de avaliação"
            : conteudo.eva.situacao === "informada"
              ? `${conteudo.eva.valor}/10`
              : `Não avaliada: ${conteudo.eva.justificativa}`}
        </dd>
      </div>
    </dl>
  );
}
export function AvaliacoesFisioterapia({
  prontuarioId,
  proprio,
  fuso,
  aoBloquear,
  aoAlterar,
  bloqueadoExternamente = false,
}: {
  prontuarioId: string;
  proprio: boolean;
  fuso: string;
  aoBloquear: (v: boolean) => void;
  aoAlterar: () => Promise<void>;
  bloqueadoExternamente?: boolean;
}) {
  const [documentosAbertos, setDocumentosAbertos] = useState(false);
  const [lista, setLista] = useState<ListaAvaliacoes | null>(null),
    [registro, setRegistro] = useState<AvaliacaoLida | null>(null);
  const [form, setForm] = useState(vazia),
    [modo, setModo] = useState<"novo" | "avaliacao" | "adendo" | null>(null),
    [adendo, setAdendo] = useState("");
  const [situacaoEva, setSituacaoEva] = useState<"pendente" | "informada" | "nao_avaliada">(
    "pendente",
  );
  const [sujo, setSujo] = useState(false),
    [ocupado, setOcupado] = useState(false),
    [erro, setErro] = useState(""),
    [aviso, setAviso] = useState("");
  const [campos, setCampos] = useState<Record<string, string>>({}),
    [conflito, setConflito] = useState(false),
    [atual, setAtual] = useState<AvaliacaoLida | null>(null);
  const [confirmar, setConfirmar] = useState<"finalizar" | "descartar" | null>(null),
    [conferido, setConferido] = useState(false);
  const chave = useRef(""),
    erroRef = useRef<HTMLParagraphElement>(null),
    avisoRef = useRef<HTMLParagraphElement>(null),
    editorRef = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    aoBloquear(sujo || ocupado || documentosAbertos);
    return () => aoBloquear(false);
  }, [sujo, ocupado, aoBloquear, documentosAbertos]);
  useEffect(() => {
    if (!sujo) return;
    const sair = (e: BeforeUnloadEvent) => {
      e.preventDefault();
    };
    window.addEventListener("beforeunload", sair);
    return () => window.removeEventListener("beforeunload", sair);
  }, [sujo]);
  const data = (s: string) =>
    new Intl.DateTimeFormat("pt-BR", {
      timeZone: fuso,
      dateStyle: "short",
      timeStyle: "short",
    }).format(new Date(s));
  function limparMensagens() {
    setErro("");
    setAviso("");
    setCampos({});
  }
  async function executar(acao: () => Promise<void>) {
    setOcupado(true);
    limparMensagens();
    try {
      await acao();
    } catch (e) {
      setConfirmar(null);
      if (e instanceof FalhaRequisicao) {
        setCampos(e.campos ?? {});
        if (e.codigo === "VERSAO" || e.codigo === "FINALIZADO") setConflito(true);
      }
      setErro(
        e instanceof Error ? e.message : "Operação indisponível. Seus campos foram preservados.",
      );
      requestAnimationFrame(() => erroRef.current?.focus());
    } finally {
      setOcupado(false);
    }
  }
  async function listar(depois?: string) {
    const d = await consultar<ListaAvaliacoes>({
      tipo: "lista",
      prontuarioId,
      ...(depois ? { depois } : {}),
    });
    setLista((l) => (depois && l ? { ...d, itens: [...l.itens, ...d.itens] } : d));
  }
  function mostrar(r: AvaliacaoLida) {
    setRegistro(r);
    setAtual(null);
    setConflito(false);
    setModo("avaliacao");
    if ("queixaPrincipal" in r.conteudo) {
      setForm(r.conteudo);
      setSituacaoEva(r.conteudo.eva?.situacao ?? "pendente");
    }
    setSujo(false);
    requestAnimationFrame(() => editorRef.current?.focus());
  }
  async function ler(id: string) {
    mostrar(await consultar<AvaliacaoLida>({ tipo: "registro", registroId: id }));
  }
  function novo() {
    limparMensagens();
    setRegistro(null);
    setForm(vazia());
    setSituacaoEva("pendente");
    setModo("novo");
    setSujo(true);
    setConflito(false);
    setAtual(null);
    chave.current = crypto.randomUUID();
    requestAnimationFrame(() => editorRef.current?.focus());
  }
  function editar(k: keyof typeof rotulos, valor: string) {
    setForm((f) => ({ ...f, [k]: valor }));
    setSujo(true);
  }
  function falhaCampos(issues: { path: PropertyKey[]; message: string }[]) {
    setCampos(Object.fromEntries(issues.map((i) => [i.path.join("."), i.message])));
    setErro(issues.find((i) => !i.path.length)?.message ?? "Confira os campos indicados.");
    requestAnimationFrame(() => erroRef.current?.focus());
  }
  async function salvar(e: FormEvent) {
    e.preventDefault();
    const validado = avaliacaoSchema.safeParse(form);
    if (!validado.success) {
      falhaCampos(validado.error.issues);
      return;
    }
    await executar(async () => {
      const r = await mutacaoJson<{ id: string }>(
        "/api/prontuario/fisioterapia",
        "POST",
        modo === "novo"
          ? { acao: "criar", prontuarioId, chavePedido: chave.current, conteudo: validado.data }
          : {
              acao: "editar",
              registroId: registro!.id,
              versao: registro!.versao,
              conteudo: validado.data,
            },
      );
      await ler(r.id);
      await listar();
      await aoAlterar();
      setAviso("Rascunho salvo. A gravação foi registrada na auditoria.");
      requestAnimationFrame(() => avisoRef.current?.focus());
    });
  }
  function revisar() {
    const v = avaliacaoFinalSchema.safeParse(form);
    if (!v.success) {
      falhaCampos(v.error.issues);
      return;
    }
    setConferido(false);
    setConfirmar("finalizar");
  }
  async function finalizar(e: FormEvent) {
    e.preventDefault();
    if (!conferido || !registro) return;
    await executar(async () => {
      await mutacaoJson("/api/prontuario/fisioterapia", "POST", {
        acao: "finalizar",
        registroId: registro.id,
        versao: registro.versao,
      });
      setConfirmar(null);
      await ler(registro.id);
      await listar();
      await aoAlterar();
      setAviso("Avaliação finalizada. Complementações devem ser feitas por adendo.");
      requestAnimationFrame(() => avisoRef.current?.focus());
    });
  }
  function iniciarAdendo() {
    setAdendo("");
    setModo("adendo");
    setSujo(true);
    chave.current = crypto.randomUUID();
    limparMensagens();
  }
  async function salvarAdendo(e: FormEvent) {
    e.preventDefault();
    const v = adendoAvaliacaoSchema.safeParse({ formato: 1, texto: adendo });
    if (!v.success) {
      falhaCampos(v.error.issues);
      return;
    }
    await executar(async () => {
      const r = await mutacaoJson<{ id: string }>("/api/prontuario/fisioterapia", "POST", {
        acao: "adendo",
        registroId: registro!.id,
        chavePedido: chave.current,
        conteudo: v.data,
      });
      await ler(r.id);
      await listar();
      await aoAlterar();
      setAviso("Adendo registrado sem alterar a avaliação original.");
      requestAnimationFrame(() => avisoRef.current?.focus());
    });
  }
  function fechar() {
    setModo(null);
    setRegistro(null);
    setSujo(false);
    setConflito(false);
    setAtual(null);
    setConfirmar(null);
    limparMensagens();
  }
  function usarAtual(manter: boolean) {
    if (!atual) return;
    const anteriores = form;
    const situacaoLocal = situacaoEva;
    mostrar(atual);
    if (manter) {
      setForm(anteriores);
      setSituacaoEva(situacaoLocal);
      setSujo(true);
    }
    setAviso(
      manter
        ? "Versão atual carregada. Seus campos foram mantidos; confira antes de salvar."
        : "Conteúdo atual carregado. Campos locais substituídos por sua escolha.",
    );
  }
  const erroEva = Object.entries(campos).find(([k]) => k === "eva" || k.startsWith("eva."))?.[1];
  const editavel =
    modo === "novo" ||
    (registro?.proprio && registro.estado === "rascunho" && registro.tipo === "avaliacao");
  return (
    <fieldset className="area-clinica" disabled={bloqueadoExternamente}>
      <section
        className="avaliacoes-fisio"
        aria-labelledby="avaliacoes-fisio-titulo"
        aria-busy={ocupado}
      >
        <div className="titulo-prontuario">
          <div>
            <p className="especialidades">Fisioterapia</p>
            <h2 id="avaliacoes-fisio-titulo">Avaliações clínicas</h2>
          </div>
          <div className="acoes-avaliacao">
            <button
              type="button"
              disabled={ocupado || sujo}
              onClick={() => void executar(() => listar())}
            >
              Consultar avaliações
            </button>
            {proprio && (
              <button
                type="button"
                className="primario-prontuario"
                disabled={ocupado || sujo}
                onClick={novo}
              >
                Nova avaliação
              </button>
            )}
          </div>
        </div>
        {ocupado && <p role="status">Validando acesso e registro…</p>}
        {erro && (
          <p role="alert" className="erro-prontuario" ref={erroRef} tabIndex={-1}>
            {erro}
          </p>
        )}
        {aviso && (
          <p role="status" className="sucesso-prontuario" ref={avisoRef} tabIndex={-1}>
            {aviso}
          </p>
        )}
        {lista && (
          <>
            <ul className="lista-prontuarios">
              {lista.itens.map((r) => (
                <li key={r.id}>
                  <div>
                    <strong>
                      {r.tipo === "adendo" ? "Adendo de avaliação" : "Avaliação fisioterapêutica"}
                    </strong>
                    <p>
                      {r.autorNome} · {data(r.criadoEm)}
                    </p>
                    <span className={`estado-avaliacao estado-avaliacao--${r.estado}`}>
                      {r.estado === "finalizado" ? "Finalizado" : "Rascunho"} · versão {r.versao}
                    </span>
                  </div>
                  <button
                    type="button"
                    disabled={ocupado || sujo}
                    onClick={() => void executar(() => ler(r.id))}
                  >
                    Abrir {r.tipo === "adendo" ? "adendo" : "avaliação"}
                    <span className="somente-leitor"> de {data(r.criadoEm)}</span>
                  </button>
                </li>
              ))}
            </ul>
            {!lista.itens.length && <p>Nenhuma avaliação disponível neste prontuário.</p>}
            {lista.proximo && (
              <button
                type="button"
                disabled={ocupado || sujo}
                onClick={() => void executar(() => listar(lista.proximo!))}
              >
                Registros anteriores
              </button>
            )}
          </>
        )}
        {modo && (
          <section className="editor-avaliacao" aria-labelledby="editor-avaliacao-titulo">
            <div className="titulo-prontuario">
              <div>
                <h3 id="editor-avaliacao-titulo" ref={editorRef} tabIndex={-1}>
                  {modo === "novo"
                    ? "Nova avaliação fisioterapêutica"
                    : modo === "adendo"
                      ? "Complementar avaliação"
                      : registro?.tipo === "adendo"
                        ? "Adendo registrado"
                        : "Avaliação fisioterapêutica"}
                </h3>
                <p>
                  {registro
                    ? `${registro.autorNome} · versão ${registro.versao} · ${registro.estado === "finalizado" ? "Finalizado" : "Rascunho"}`
                    : "Rascunho ainda não salvo"}
                </p>
              </div>
              <button
                type="button"
                disabled={ocupado}
                onClick={() => (sujo ? setConfirmar("descartar") : fechar())}
              >
                Fechar edição
              </button>
            </div>
            {conflito && (
              <aside className="conflito-avaliacao">
                <p>
                  Seus campos foram preservados. Consulte a versão atual para comparar antes de
                  decidir o que salvar.
                </p>
                <button
                  type="button"
                  disabled={ocupado}
                  onClick={() =>
                    void executar(async () =>
                      setAtual(
                        await consultar<AvaliacaoLida>({
                          tipo: "registro",
                          registroId: registro!.id,
                        }),
                      ),
                    )
                  }
                >
                  Consultar versão atual
                </button>
                {atual && (
                  <>
                    <h4>Conteúdo atual · versão {atual.versao}</h4>
                    <Resumo conteudo={atual.conteudo} />
                    <div className="acoes-avaliacao">
                      {atual.estado === "rascunho" && atual.proprio && (
                        <button type="button" disabled={ocupado} onClick={() => usarAtual(true)}>
                          Manter meus campos sobre a versão atual
                        </button>
                      )}
                      <button type="button" disabled={ocupado} onClick={() => usarAtual(false)}>
                        Usar conteúdo atual
                      </button>
                    </div>
                  </>
                )}
              </aside>
            )}
            {modo === "adendo" ? (
              <form onSubmit={salvarAdendo}>
                <p>
                  O adendo será registrado como complemento finalizado. A avaliação original será
                  preservada.
                </p>
                <label htmlFor="avaliacao-adendo">Complementação</label>
                <textarea
                  id="avaliacao-adendo"
                  value={adendo}
                  maxLength={8000}
                  rows={6}
                  disabled={ocupado}
                  aria-invalid={!!campos.texto}
                  aria-describedby={campos.texto ? "erro-adendo" : undefined}
                  onChange={(e) => {
                    setAdendo(e.target.value);
                    setSujo(true);
                  }}
                />
                {campos.texto && (
                  <p id="erro-adendo" className="erro-campo-avaliacao">
                    {campos.texto}
                  </p>
                )}
                <button type="submit" className="primario-prontuario" disabled={ocupado}>
                  Registrar adendo
                </button>
              </form>
            ) : editavel ? (
              <form onSubmit={salvar}>
                <p className="situacao-edicao" role="status">
                  {sujo ? "Há campos locais ainda não salvos." : "Você está vendo a versão salva."}
                </p>
                {(Object.keys(rotulos) as (keyof typeof rotulos)[]).map((k) => (
                  <div className="campo-avaliacao" key={k}>
                    <label htmlFor={`avaliacao-${k}`}>{rotulos[k]}</label>
                    <textarea
                      id={`avaliacao-${k}`}
                      value={form[k]}
                      maxLength={4000}
                      rows={4}
                      disabled={ocupado}
                      aria-invalid={!!campos[k]}
                      aria-describedby={`${k}-limite${campos[k] ? ` erro-${k}` : ""}`}
                      onChange={(e) => editar(k, e.target.value)}
                    />
                    <p className="limite-campo-avaliacao" id={`${k}-limite`}>
                      Até 4.000 caracteres.
                    </p>
                    {campos[k] && (
                      <p id={`erro-${k}`} className="erro-campo-avaliacao">
                        {campos[k]}
                      </p>
                    )}
                  </div>
                ))}
                <fieldset
                  disabled={ocupado}
                  className="eva-avaliacao"
                  aria-describedby={erroEva ? "erro-eva" : undefined}
                >
                  <legend>Escala visual analógica de dor (EVA)</legend>
                  <label htmlFor="avaliacao-eva-situacao">Situação da avaliação de dor</label>
                  <select
                    id="avaliacao-eva-situacao"
                    value={situacaoEva}
                    onChange={(e) => {
                      setSituacaoEva(e.target.value as "pendente" | "informada" | "nao_avaliada");
                      setForm((f) => ({
                        ...f,
                        eva:
                          e.target.value === "pendente"
                            ? null
                            : e.target.value === "informada"
                              ? null
                              : { situacao: "nao_avaliada", justificativa: "" },
                      }));
                      setSujo(true);
                    }}
                  >
                    <option value="pendente">Pendente de avaliação</option>
                    <option value="informada">EVA informada</option>
                    <option value="nao_avaliada">Não avaliada, com justificativa</option>
                  </select>
                  {situacaoEva === "informada" && (
                    <>
                      <label htmlFor="avaliacao-eva-valor">Dor informada (0 a 10)</label>
                      <select
                        id="avaliacao-eva-valor"
                        value={form.eva?.situacao === "informada" ? form.eva.valor : ""}
                        onChange={(e) => {
                          setForm((f) => ({
                            ...f,
                            eva:
                              e.target.value === ""
                                ? null
                                : { situacao: "informada", valor: Number(e.target.value) },
                          }));
                          setSujo(true);
                        }}
                      >
                        <option value="">Selecione a intensidade da dor</option>
                        {Array.from({ length: 11 }, (_, n) => (
                          <option key={n} value={n}>
                            {n}
                            {n === 0 ? " — sem dor" : n === 10 ? " — dor máxima" : ""}
                          </option>
                        ))}
                      </select>
                    </>
                  )}
                  {form.eva?.situacao === "nao_avaliada" && (
                    <>
                      <label htmlFor="avaliacao-eva-justificativa">
                        Justificativa da ausência de EVA
                      </label>
                      <textarea
                        id="avaliacao-eva-justificativa"
                        value={form.eva.justificativa}
                        maxLength={500}
                        rows={3}
                        onChange={(e) => {
                          setForm((f) => ({
                            ...f,
                            eva: { situacao: "nao_avaliada", justificativa: e.target.value },
                          }));
                          setSujo(true);
                        }}
                      />
                    </>
                  )}
                  {erroEva && (
                    <p id="erro-eva" className="erro-campo-avaliacao">
                      {erroEva}
                    </p>
                  )}
                </fieldset>
                <div className="acoes-avaliacao">
                  <button
                    type="submit"
                    className="primario-prontuario"
                    disabled={ocupado || conflito || (!sujo && modo !== "novo")}
                  >
                    Salvar rascunho
                  </button>
                  {registro && (
                    <button type="button" disabled={ocupado || sujo || conflito} onClick={revisar}>
                      Revisar e finalizar
                    </button>
                  )}
                </div>
              </form>
            ) : (
              registro && (
                <>
                  <Resumo conteudo={registro.conteudo} />
                  {registro.proprio &&
                    registro.tipo !== "adendo" &&
                    registro.estado === "finalizado" && (
                      <DocumentosDoRegistro
                        key={registro.id}
                        registroId={registro.id}
                        recurso="fisioterapia"
                        fuso={fuso}
                        aoBloquear={setDocumentosAbertos}
                        desabilitado={ocupado}
                      />
                    )}

                  {registro.tipo === "adendo" && registro.adendoDeId && (
                    <button
                      type="button"
                      disabled={ocupado || sujo}
                      onClick={() => void executar(() => ler(registro.adendoDeId!))}
                    >
                      Abrir avaliação original
                    </button>
                  )}
                  {registro.tipo === "avaliacao" &&
                    registro.estado === "finalizado" &&
                    registro.proprio && (
                      <button type="button" disabled={ocupado} onClick={iniciarAdendo}>
                        Adicionar adendo
                      </button>
                    )}
                </>
              )
            )}
          </section>
        )}
        <Dialogo
          aberto={confirmar === "finalizar"}
          titulo="Finalizar avaliação"
          descricao="Confira o conteúdo salvo. Depois de finalizar, complementações serão registradas por adendo."
          aoFechar={() => setConfirmar(null)}
        >
          {confirmar === "finalizar" && <Resumo conteudo={form} />}
          <form onSubmit={finalizar}>
            <label className="conferencia-avaliacao">
              <input
                type="checkbox"
                checked={conferido}
                required
                disabled={ocupado}
                onChange={(e) => setConferido(e.target.checked)}
              />
              Conferi a avaliação e desejo finalizar este registro.
            </label>
            <button type="submit" className="primario-prontuario" disabled={ocupado || !conferido}>
              Confirmar finalização
            </button>
          </form>
        </Dialogo>
        <Dialogo
          aberto={confirmar === "descartar"}
          titulo="Descartar campos locais?"
          descricao="Os campos ainda não salvos serão descartados. Registros já salvos permanecem no prontuário."
          aoFechar={() => setConfirmar(null)}
        >
          <button type="button" onClick={fechar}>
            Descartar campos e fechar
          </button>
          <button type="button" onClick={() => setConfirmar(null)}>
            Continuar editando
          </button>
        </Dialogo>
      </section>
    </fieldset>
  );
}
