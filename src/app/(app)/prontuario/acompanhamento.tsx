"use client";
import { DocumentosDoRegistro } from "./documentos";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Dialogo } from "@/shared/ui/componentes";
import { FalhaRequisicao, mutacaoJson } from "@/shared/http/cliente";
import {
  validarConteudoFisio,
  type EvolucaoFisio,
  type PlanoFisio,
  type ExerciciosFisio,
} from "@/modules/prontuario/domain/fisioterapia/acompanhamento";
import type {
  AvaliacaoLida,
  ListaAvaliacoes,
  ListaSessoesEvolucao,
} from "@/modules/prontuario/application/avaliacoes";
import { ResumoAcompanhamento, nomesRegistros } from "./resumo-acompanhamento";
import { z } from "zod";
type Tipo = "evolucao" | "plano" | "exercicios";
type Conteudo = EvolucaoFisio | PlanoFisio | ExerciciosFisio;
const vazio = (t: Tipo): Conteudo =>
  t === "evolucao"
    ? { formato: 1, descricao: "", conduta: "", resposta: "", eva: null }
    : t === "plano"
      ? {
          formato: 1,
          objetivos: "",
          orientacao: "",
          frequencia: "",
          vigencia: { inicio: "", fim: "" },
        }
      : { formato: 1, exercicios: [] };
const ehConteudo = (c: AvaliacaoLida["conteudo"]): c is Conteudo =>
  "descricao" in c || "vigencia" in c || "exercicios" in c;
async function consultar<T>(d: Record<string, string>): Promise<T> {
  const r = await fetch(`/api/prontuario/fisioterapia?${new URLSearchParams(d)}`, {
    cache: "no-store",
  });
  const j = await r.json();
  if (!r.ok) throw new FalhaRequisicao(j.erro ?? "Consulta indisponível.", r.status);
  return j;
}
export function AcompanhamentoFisio({
  prontuarioId,
  proprio,
  fuso,
  aoBloquear,
  aoAlterar,
  bloqueadoExternamente,
}: {
  prontuarioId: string;
  proprio: boolean;
  fuso: string;
  aoBloquear: (v: boolean) => void;
  aoAlterar: () => Promise<void>;
  bloqueadoExternamente: boolean;
}) {
  const [documentosAbertos, setDocumentosAbertos] = useState(false);
  const [lista, setLista] = useState<ListaAvaliacoes | null>(null),
    [registro, setRegistro] = useState<AvaliacaoLida | null>(null),
    [atual, setAtual] = useState<AvaliacaoLida | null>(null);
  const [tipo, setTipo] = useState<Tipo>("evolucao"),
    [form, setForm] = useState<Conteudo>(() => vazio("evolucao")),
    [modo, setModo] = useState<"novo" | "registro" | "adendo" | null>(null),
    [adendo, setAdendo] = useState("");
  const [sessoes, setSessoes] = useState<ListaSessoesEvolucao>({ itens: [], proximo: null }),
    [sessaoId, setSessaoId] = useState("");
  const [ocupado, setOcupado] = useState(false),
    [sujo, setSujo] = useState(false),
    [conflito, setConflito] = useState(false),
    [erro, setErro] = useState(""),
    [aviso, setAviso] = useState("");
  const [campos, setCampos] = useState<Record<string, string>>({}),
    [dialogo, setDialogo] = useState<"finalizar" | "descartar" | null>(null),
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
    const sair = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", sair);
    return () => window.removeEventListener("beforeunload", sair);
  }, [sujo]);
  useEffect(() => {
    if (aviso) avisoRef.current?.focus();
  }, [aviso]);
  useEffect(() => {
    if (erro) erroRef.current?.focus();
  }, [erro]);
  const data = (d: string) =>
    new Intl.DateTimeFormat("pt-BR", {
      timeZone: fuso,
      dateStyle: "short",
      timeStyle: "short",
    }).format(new Date(d));
  function limpar() {
    setErro("");
    setAviso("");
    setCampos({});
  }
  function sucesso(s: string) {
    setAviso(s);
    requestAnimationFrame(() => avisoRef.current?.focus());
  }
  function falhar(e: unknown) {
    setDialogo(null);
    if (e instanceof z.ZodError) {
      setCampos(Object.fromEntries(e.issues.map((i) => [i.path.join("."), i.message])));
      setErro(e.issues.find((i) => !i.path.length)?.message ?? "Confira os campos indicados.");
    } else {
      if (e instanceof FalhaRequisicao) {
        setCampos(e.campos ?? {});
        if (e.codigo === "VERSAO" || e.codigo === "FINALIZADO") setConflito(true);
      }
      setErro(
        e instanceof Error ? e.message : "Operação indisponível; seus campos foram preservados.",
      );
    }
    requestAnimationFrame(() => erroRef.current?.focus());
  }
  async function executar(a: () => Promise<void>) {
    setOcupado(true);
    limpar();
    try {
      await a();
    } catch (e) {
      falhar(e);
    } finally {
      setOcupado(false);
    }
  }
  async function listar(depois?: string) {
    const d = await consultar<ListaAvaliacoes>({
      tipo: "lista",
      categoria: "acompanhamento",
      prontuarioId,
      ...(depois ? { depois } : {}),
    });
    setLista((l) => (depois && l ? { ...d, itens: [...l.itens, ...d.itens] } : d));
  }
  async function listarSessoes(depois?: string) {
    const d = await consultar<ListaSessoesEvolucao>({
      tipo: "sessoes",
      prontuarioId,
      ...(depois ? { depois } : {}),
    });
    setSessoes((s) => (depois ? { ...d, itens: [...s.itens, ...d.itens] } : d));
  }
  async function novo(t: Tipo) {
    if (t === "evolucao") await listarSessoes();
    limpar();
    setTipo(t);
    setForm(vazio(t));
    setRegistro(null);
    setAtual(null);
    setConflito(false);
    setSessaoId("");
    setModo("novo");
    setSujo(true);
    chave.current = crypto.randomUUID();
    requestAnimationFrame(() => editorRef.current?.focus());
  }
  function mostrar(r: AvaliacaoLida) {
    setRegistro(r);
    setAtual(null);
    setConflito(false);
    setModo("registro");
    setSujo(false);
    setSessaoId(r.sessaoId ?? "");
    if (ehConteudo(r.conteudo)) {
      setForm(r.conteudo);
      setTipo(r.tipo as Tipo);
    }
    requestAnimationFrame(() => editorRef.current?.focus());
  }
  async function ler(id: string) {
    mostrar(await consultar<AvaliacaoLida>({ tipo: "registro", registroId: id }));
  }
  function alterar(c: Conteudo) {
    setForm(c);
    setSujo(true);
  }
  async function salvar(e: FormEvent) {
    e.preventDefault();
    await executar(async () => {
      const c = validarConteudoFisio(tipo, form);
      const r = await mutacaoJson<{ id: string }>(
        "/api/prontuario/fisioterapia",
        "POST",
        modo === "novo"
          ? {
              acao: "criar",
              tipo,
              prontuarioId,
              chavePedido: chave.current,
              ...(tipo === "evolucao" ? { sessaoId } : {}),
              conteudo: c,
            }
          : { acao: "editar", registroId: registro!.id, versao: registro!.versao, conteudo: c },
      );
      await ler(r.id);
      await listar();
      await aoAlterar();
      sucesso("Rascunho clínico salvo e auditado.");
    });
  }
  function revisar() {
    limpar();
    try {
      validarConteudoFisio(tipo, form, true);
      setConferido(false);
      setDialogo("finalizar");
    } catch (e) {
      falhar(e);
    }
  }
  async function finalizar(e: FormEvent) {
    e.preventDefault();
    if (!conferido) return;
    await executar(async () => {
      await mutacaoJson("/api/prontuario/fisioterapia", "POST", {
        acao: "finalizar",
        registroId: registro!.id,
        versao: registro!.versao,
      });
      setDialogo(null);
      await ler(registro!.id);
      await listar();
      await aoAlterar();
      sucesso("Registro clínico finalizado. Complementações exigem adendo.");
    });
  }
  async function salvarAdendo(e: FormEvent) {
    e.preventDefault();
    await executar(async () => {
      const c = validarConteudoFisio("adendo", { formato: 1, texto: adendo });
      const r = await mutacaoJson<{ id: string }>("/api/prontuario/fisioterapia", "POST", {
        acao: "adendo",
        registroId: registro!.id,
        chavePedido: chave.current,
        conteudo: c,
      });
      await ler(r.id);
      await listar();
      await aoAlterar();
      sucesso("Adendo clínico registrado; original preservado.");
    });
  }
  function fechar() {
    setRegistro(null);
    setModo(null);
    setSujo(false);
    setDialogo(null);
    setAtual(null);
    setConflito(false);
    limpar();
  }
  function usarAtual(manter: boolean) {
    if (!atual) return;
    const local = form;
    mostrar(atual);
    if (manter) {
      setForm(local);
      setSujo(true);
    }
    sucesso(
      manter
        ? "Versão atual carregada; seus campos foram mantidos. Confira antes de salvar."
        : "Conteúdo atual carregado por sua escolha.",
    );
  }
  function campo(
    path: string,
    label: string,
    valor: string,
    mudar: (s: string) => void,
    op: { data?: boolean; curto?: boolean; max?: number } = {},
  ) {
    const id = `acomp-${path.replaceAll(".", "-")}`,
      err = campos[path];
    return (
      <div className="campo-avaliacao" key={path}>
        <label htmlFor={id}>{label}</label>
        {op.data || op.curto ? (
          <input
            type={op.data ? "date" : "text"}
            id={id}
            value={valor}
            maxLength={op.max ?? 200}
            onChange={(e) => mudar(e.target.value)}
            aria-invalid={!!err}
            aria-describedby={`${id}-ajuda${err ? ` ${id}-erro` : ""}`}
          />
        ) : (
          <textarea
            id={id}
            value={valor}
            maxLength={op.max ?? 4000}
            rows={3}
            onChange={(e) => mudar(e.target.value)}
            aria-invalid={!!err}
            aria-describedby={`${id}-ajuda${err ? ` ${id}-erro` : ""}`}
          />
        )}
        <p className="limite-campo-avaliacao" id={`${id}-ajuda`}>
          {op.data
            ? valor
              ? `Data selecionada: ${valor.split("-").reverse().join("/")}.`
              : "Escolha a data no calendário."
            : `Até ${op.max ?? (op.curto ? 200 : 4000)} caracteres.`}
        </p>
        {err && (
          <p id={`${id}-erro`} className="erro-campo-avaliacao">
            {err}
          </p>
        )}
      </div>
    );
  }
  const editavel =
    modo === "novo" ||
    (registro?.proprio && registro.estado === "rascunho" && registro.tipo !== "adendo");
  return (
    <fieldset className="area-clinica" disabled={bloqueadoExternamente}>
      <section
        className="acompanhamento-fisio"
        aria-labelledby="acompanhamento-titulo"
        aria-busy={ocupado}
      >
        <div className="titulo-prontuario">
          <h2 id="acompanhamento-titulo">Evolução e tratamento</h2>
          <button
            type="button"
            disabled={ocupado || sujo}
            onClick={() => void executar(() => listar())}
          >
            Consultar acompanhamento
          </button>
        </div>
        {proprio && (
          <div className="acoes-avaliacao">
            {(
              [
                ["evolucao", "Nova evolução"],
                ["plano", "Novo plano"],
                ["exercicios", "Prescrever exercícios"],
              ] as const
            ).map(([t, n]) => (
              <button
                key={t}
                className={t === "evolucao" ? "primario-prontuario" : undefined}
                type="button"
                disabled={ocupado || sujo}
                onClick={() => void executar(() => novo(t))}
              >
                {n}
              </button>
            ))}
          </div>
        )}
        {erro && (
          <p role="alert" tabIndex={-1} ref={erroRef} className="erro-prontuario">
            {erro}
          </p>
        )}
        {aviso && (
          <p role="status" tabIndex={-1} ref={avisoRef} className="sucesso-prontuario">
            {aviso}
          </p>
        )}
        {ocupado && <p role="status">Validando acesso e registro…</p>}
        {lista && (
          <>
            <ul className="lista-prontuarios">
              {lista.itens.map((r) => (
                <li key={r.id}>
                  <div>
                    <strong>{nomesRegistros[r.tipo]}</strong>
                    <p>
                      {r.autorNome} · {data(r.criadoEm)}
                    </p>
                    {r.sessaoInicio && <p>Sessão: {data(r.sessaoInicio)}</p>}
                    <span className={`estado-avaliacao estado-avaliacao--${r.estado}`}>
                      {r.estado === "rascunho" ? "Rascunho" : "Finalizado"} · versão {r.versao}
                    </span>
                  </div>
                  <button
                    type="button"
                    disabled={ocupado || sujo}
                    onClick={() => void executar(() => ler(r.id))}
                  >
                    Abrir registro
                    <span className="somente-leitor">
                      {" "}
                      {nomesRegistros[r.tipo]} de {data(r.criadoEm)}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
            {!lista.itens.length && <p>Nenhum registro de acompanhamento disponível.</p>}
            {lista.proximo && (
              <button
                type="button"
                disabled={ocupado || sujo}
                onClick={() => void executar(() => listar(lista.proximo!))}
              >
                Mais registros de acompanhamento
              </button>
            )}
          </>
        )}
        {modo && (
          <section className="editor-avaliacao" aria-labelledby="acomp-editor">
            <div className="titulo-prontuario">
              <div>
                <h3 id="acomp-editor" ref={editorRef} tabIndex={-1}>
                  {modo === "adendo"
                    ? "Complementar registro"
                    : modo === "novo"
                      ? nomesRegistros[tipo]
                      : nomesRegistros[registro!.tipo]}
                </h3>
                <p>
                  {registro
                    ? `${registro.autorNome} · versão ${registro.versao} · ${registro.estado === "rascunho" ? "Rascunho" : "Finalizado"}`
                    : "Rascunho ainda não salvo"}
                </p>
                {registro?.sessaoInicio && <p>Sessão vinculada: {data(registro.sessaoInicio)}</p>}
              </div>
              <button
                type="button"
                disabled={ocupado}
                onClick={() => (sujo ? setDialogo("descartar") : fechar())}
              >
                Fechar registro
              </button>
            </div>
            {conflito && (
              <aside className="conflito-avaliacao">
                <p>Seus campos foram preservados. Compare a versão atual antes de reenviar.</p>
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
                  Consultar versão atual do registro
                </button>
                {atual && (
                  <>
                    <h4>Versão atual: {atual.versao}</h4>
                    <ResumoAcompanhamento conteudo={atual.conteudo} />
                    {atual.estado === "rascunho" && atual.proprio && (
                      <button type="button" onClick={() => usarAtual(true)}>
                        Manter meus campos sobre a versão atual
                      </button>
                    )}
                    <button type="button" onClick={() => usarAtual(false)}>
                      Usar conteúdo atual
                    </button>
                  </>
                )}
              </aside>
            )}
            {modo === "adendo" ? (
              <form onSubmit={salvarAdendo}>
                {campo("texto", "Texto do adendo", adendo, setAdendo, { max: 8000 })}
                <button type="submit" className="primario-prontuario" disabled={ocupado}>
                  Registrar adendo clínico
                </button>
              </form>
            ) : editavel ? (
              <form onSubmit={salvar}>
                <fieldset className="campos-clinicos" disabled={ocupado}>
                  {modo === "novo" && tipo === "evolucao" && (
                    <div className="campo-avaliacao">
                      <label htmlFor="acomp-sessao">Sessão realizada</label>
                      <select
                        id="acomp-sessao"
                        value={sessaoId}
                        required
                        onChange={(e) => {
                          setSessaoId(e.target.value);
                          setSujo(true);
                        }}
                      >
                        <option value="">Selecione uma sessão</option>
                        {sessoes.itens.map((s) => (
                          <option key={s.id} value={s.id}>
                            {data(s.inicio)}
                          </option>
                        ))}
                      </select>
                      <p>
                        Somente suas sessões iniciadas, com comparecimento e sem evolução principal.
                      </p>
                      {!sessoes.itens.length && (
                        <p>Nenhuma sessão elegível. Confira o comparecimento na agenda.</p>
                      )}
                      {sessoes.proximo && (
                        <button
                          type="button"
                          onClick={() => void executar(() => listarSessoes(sessoes.proximo!))}
                        >
                          Carregar mais sessões
                        </button>
                      )}
                    </div>
                  )}
                  {"descricao" in form && (
                    <>
                      {campo("descricao", "Descrição da evolução", form.descricao, (s) =>
                        alterar({ ...form, descricao: s }),
                      )}
                      {campo("conduta", "Conduta realizada", form.conduta, (s) =>
                        alterar({ ...form, conduta: s }),
                      )}
                      {campo("resposta", "Resposta ao atendimento", form.resposta, (s) =>
                        alterar({ ...form, resposta: s }),
                      )}
                      <div className="campo-avaliacao">
                        <label htmlFor="acomp-eva">EVA na evolução</label>
                        <select
                          id="acomp-eva"
                          aria-invalid={!!campos.eva}
                          aria-describedby={campos.eva ? "acomp-erro-eva" : undefined}
                          value={
                            form.eva === null
                              ? "pendente"
                              : form.eva.situacao === "informada"
                                ? String(form.eva.valor)
                                : "ausente"
                          }
                          onChange={(e) =>
                            alterar({
                              ...form,
                              eva:
                                e.target.value === "pendente"
                                  ? null
                                  : e.target.value === "ausente"
                                    ? { situacao: "nao_avaliada", justificativa: "" }
                                    : { situacao: "informada", valor: Number(e.target.value) },
                            })
                          }
                        >
                          <option value="pendente">Pendente</option>
                          {Array.from({ length: 11 }, (_, n) => (
                            <option key={n} value={String(n)}>
                              {n}/10{n === 0 ? " — sem dor" : ""}
                            </option>
                          ))}
                          <option value="ausente">Não avaliada, com justificativa</option>
                        </select>
                        {form.eva?.situacao === "nao_avaliada" &&
                          campo(
                            "eva.justificativa",
                            "Justificativa da EVA",
                            form.eva.justificativa,
                            (s) =>
                              alterar({
                                ...form,
                                eva: { situacao: "nao_avaliada", justificativa: s },
                              }),
                            { max: 500 },
                          )}
                        {campos.eva && (
                          <p id="acomp-erro-eva" className="erro-campo-avaliacao">
                            {campos.eva}
                          </p>
                        )}
                      </div>
                    </>
                  )}
                  {"vigencia" in form && (
                    <>
                      {campo("objetivos", "Objetivos do plano", form.objetivos, (s) =>
                        alterar({ ...form, objetivos: s }),
                      )}
                      {campo("orientacao", "Orientação do plano", form.orientacao, (s) =>
                        alterar({ ...form, orientacao: s }),
                      )}
                      {campo(
                        "frequencia",
                        "Frequência do plano",
                        form.frequencia,
                        (s) => alterar({ ...form, frequencia: s }),
                        { curto: true },
                      )}
                      <div className="datas-vigencia">
                        {campo(
                          "vigencia.inicio",
                          "Início da vigência",
                          form.vigencia.inicio,
                          (s) => alterar({ ...form, vigencia: { ...form.vigencia, inicio: s } }),
                          { data: true },
                        )}
                        {campo(
                          "vigencia.fim",
                          "Fim da vigência",
                          form.vigencia.fim,
                          (s) => alterar({ ...form, vigencia: { ...form.vigencia, fim: s } }),
                          { data: true },
                        )}
                      </div>
                    </>
                  )}
                  {"exercicios" in form && (
                    <>
                      {form.exercicios.map((e, i) => {
                        const mudar = (p: Partial<typeof e>) =>
                          alterar({
                            ...form,
                            exercicios: form.exercicios.map((v, n) =>
                              n === i ? { ...v, ...p } : v,
                            ),
                          });
                        return (
                          <fieldset className="exercicio-form" key={i}>
                            <legend>Exercício {i + 1}</legend>
                            {campo(
                              `exercicios.${i}.nome`,
                              `Nome do exercício ${i + 1}`,
                              e.nome,
                              (s) => mudar({ nome: s }),
                              { curto: true, max: 120 },
                            )}
                            {campo(
                              `exercicios.${i}.orientacao`,
                              `Orientação do exercício ${i + 1}`,
                              e.orientacao,
                              (s) => mudar({ orientacao: s }),
                              { max: 2000 },
                            )}
                            {campo(
                              `exercicios.${i}.frequencia`,
                              `Frequência do exercício ${i + 1}`,
                              e.frequencia,
                              (s) => mudar({ frequencia: s }),
                              { curto: true },
                            )}
                            <div className="datas-vigencia">
                              {campo(
                                `exercicios.${i}.vigencia.inicio`,
                                `Início do exercício ${i + 1}`,
                                e.vigencia.inicio,
                                (s) => mudar({ vigencia: { ...e.vigencia, inicio: s } }),
                                { data: true },
                              )}
                              {campo(
                                `exercicios.${i}.vigencia.fim`,
                                `Fim do exercício ${i + 1}`,
                                e.vigencia.fim,
                                (s) => mudar({ vigencia: { ...e.vigencia, fim: s } }),
                                { data: true },
                              )}
                            </div>
                            <button
                              type="button"
                              onClick={() =>
                                alterar({
                                  ...form,
                                  exercicios: form.exercicios.filter((_, n) => n !== i),
                                })
                              }
                            >
                              Remover exercício {i + 1}
                            </button>
                          </fieldset>
                        );
                      })}
                      <button
                        type="button"
                        disabled={form.exercicios.length >= 20}
                        onClick={() =>
                          alterar({
                            ...form,
                            exercicios: [
                              ...form.exercicios,
                              {
                                nome: "",
                                orientacao: "",
                                frequencia: "",
                                vigencia: { inicio: "", fim: "" },
                              },
                            ],
                          })
                        }
                      >
                        Adicionar exercício
                      </button>
                      <p>Até 20 exercícios; conteúdo total de até 24 KiB.</p>
                      {campos.exercicios && (
                        <p className="erro-campo-avaliacao">{campos.exercicios}</p>
                      )}
                    </>
                  )}
                  <p className="situacao-edicao" role="status">
                    {sujo ? "Há campos locais ainda não salvos." : "Versão salva carregada."}
                  </p>
                  <div className="acoes-avaliacao">
                    <button
                      type="submit"
                      className="primario-prontuario"
                      disabled={conflito || (!sujo && modo !== "novo")}
                    >
                      Salvar rascunho clínico
                    </button>
                    {registro && (
                      <button type="button" disabled={sujo || conflito} onClick={revisar}>
                        Revisar e finalizar registro
                      </button>
                    )}
                  </div>
                </fieldset>
              </form>
            ) : (
              registro && (
                <>
                  <ResumoAcompanhamento conteudo={registro.conteudo} />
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
                      disabled={ocupado}
                      onClick={() => void executar(() => ler(registro.adendoDeId!))}
                    >
                      Abrir registro original
                    </button>
                  )}
                  {registro.proprio &&
                    registro.tipo !== "adendo" &&
                    registro.estado === "finalizado" && (
                      <button
                        type="button"
                        onClick={() => {
                          setModo("adendo");
                          setAdendo("");
                          setSujo(true);
                          chave.current = crypto.randomUUID();
                          limpar();
                        }}
                      >
                        Adicionar adendo ao registro
                      </button>
                    )}
                </>
              )
            )}
          </section>
        )}
        <Dialogo
          aberto={dialogo === "finalizar"}
          titulo="Finalizar registro clínico"
          descricao="Confira o conteúdo salvo. Depois de finalizar, complementações exigem adendo."
          aoFechar={() => setDialogo(null)}
        >
          {dialogo === "finalizar" && <ResumoAcompanhamento conteudo={form} />}
          <form onSubmit={finalizar}>
            <label className="conferencia-avaliacao">
              <input
                type="checkbox"
                checked={conferido}
                required
                disabled={ocupado}
                onChange={(e) => setConferido(e.target.checked)}
              />
              Conferi o registro e desejo finalizar.
            </label>
            <button type="submit" className="primario-prontuario" disabled={ocupado || !conferido}>
              Confirmar registro finalizado
            </button>
          </form>
        </Dialogo>
        <Dialogo
          aberto={dialogo === "descartar"}
          titulo="Descartar campos do registro?"
          descricao="Os campos locais não salvos serão descartados; o conteúdo salvo permanece no prontuário."
          aoFechar={() => setDialogo(null)}
        >
          <button type="button" onClick={fechar}>
            Descartar campos do registro e fechar
          </button>
          <button type="button" onClick={() => setDialogo(null)}>
            Continuar no registro
          </button>
        </Dialogo>
      </section>
    </fieldset>
  );
}
