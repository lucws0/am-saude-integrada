"use client";
import { DocumentosDoRegistro } from "./documentos";
import { useEffect, useRef, useState, useSyncExternalStore, type FormEvent } from "react";
import { z } from "zod";
import { Dialogo } from "@/shared/ui/componentes";
import { FalhaRequisicao, mutacaoJson } from "@/shared/http/cliente";
import { validarConteudoPsicologia } from "@/modules/prontuario/domain/psicologia/contratos";
import type {
  RegistroPsicologiaLido,
  ListaRegistrosPsicologia,
} from "@/modules/prontuario/application/psicologia";
type Conteudo = RegistroPsicologiaLido["conteudo"];
const camposProfissionais = {
  demanda: "Demanda atendida",
  objetivo: "Objetivo do atendimento",
  procedimentos: "Procedimentos realizados",
  evolucao: "Evolução e acompanhamento",
  encaminhamentos: "Encaminhamentos e encerramento",
};
const base = (privado: boolean): Conteudo =>
  privado
    ? { formato: 1, texto: "" }
    : {
        formato: 1,
        atendimentoEm: "",
        demanda: "",
        objetivo: "",
        procedimentos: "",
        evolucao: "",
        encaminhamentos: "",
      };
const assinar = () => () => {};
function horarioLocal(iso: string) {
  if (!iso) return "";
  const d = new Date(iso),
    p = (n: number, t = 2) => String(n).padStart(t, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}.${p(d.getMilliseconds(), 3)}`;
}
function horarioISO(local: string) {
  if (!local) return "";
  const d = new Date(local);
  if (!Number.isFinite(d.getTime())) throw new Error("Informe data e horário válidos.");
  const normal = horarioLocal(d.toISOString());
  if (normal.slice(0, 16) !== local.slice(0, 16))
    throw new Error("Esse horário não existe no fuso do dispositivo. Escolha outro horário.");
  return d.toISOString();
}
function ResumoPsicologia({ conteudo, fuso }: { conteudo: Conteudo; fuso: string }) {
  if ("texto" in conteudo)
    return <p className="texto-clinico">{conteudo.texto || "Rascunho sem texto"}</p>;
  return (
    <dl className="resumo-avaliacao">
      <div>
        <dt>Atendimento</dt>
        <dd>
          {conteudo.atendimentoEm
            ? new Intl.DateTimeFormat("pt-BR", {
                timeZone: fuso,
                dateStyle: "short",
                timeStyle: "short",
              }).format(new Date(conteudo.atendimentoEm))
            : "Pendente"}
        </dd>
      </div>
      {(Object.keys(camposProfissionais) as (keyof typeof camposProfissionais)[]).map((k) => (
        <div key={k}>
          <dt>{camposProfissionais[k]}</dt>
          <dd>{conteudo[k] || "Não informado"}</dd>
        </div>
      ))}
    </dl>
  );
}
async function consultar<T>(privado: boolean, d: Record<string, string>): Promise<T> {
  const r = await fetch(
    `/api/prontuario/${privado ? "notas-privadas" : "psicologia"}?${new URLSearchParams(d)}`,
    { cache: "no-store" },
  );
  const j = await r.json();
  if (!r.ok) throw new FalhaRequisicao(j.erro ?? "Consulta indisponível.", r.status);
  return j;
}
export function PsicologiaPainel({
  prontuarioId,
  fuso,
  aoBloquear,
  aoAlterar,
}: {
  prontuarioId: string;
  fuso: string;
  aoBloquear: (v: boolean) => void;
  aoAlterar: () => Promise<void>;
}) {
  const [notas, setNotas] = useState<{ paiId: string; lista: ListaRegistrosPsicologia } | null>(
      null,
    ),
    [ocupadoProf, setOcupadoProf] = useState(false),
    [ocupadoNotas, setOcupadoNotas] = useState(false);
  useEffect(() => {
    aoBloquear(ocupadoProf || ocupadoNotas || !!notas);
    return () => aoBloquear(false);
  }, [ocupadoProf, ocupadoNotas, notas, aoBloquear]);
  return (
    <>
      <EditorPsicologia
        privado={false}
        paiId={prontuarioId}
        fuso={fuso}
        aoBloquear={setOcupadoProf}
        aoAlterar={aoAlterar}
        bloqueadoExternamente={!!notas}
        aoAbrirNotas={(paiId, lista) => setNotas({ paiId, lista })}
      />
      {notas && (
        <EditorPsicologia
          key={notas.paiId}
          privado
          paiId={notas.paiId}
          fuso={fuso}
          aoBloquear={setOcupadoNotas}
          aoAlterar={async () => {}}
          inicial={notas.lista}
          aoFecharPrivado={() => {
            setNotas(null);
            setOcupadoNotas(false);
          }}
        />
      )}
    </>
  );
}
function EditorPsicologia({
  privado,
  paiId,
  fuso,
  aoBloquear,
  aoAlterar,
  bloqueadoExternamente = false,
  aoAbrirNotas,
  aoFecharPrivado,
  inicial,
}: {
  privado: boolean;
  paiId: string;
  fuso: string;
  aoBloquear: (v: boolean) => void;
  aoAlterar: () => Promise<void>;
  bloqueadoExternamente?: boolean;
  aoAbrirNotas?: (id: string, lista: ListaRegistrosPsicologia) => void;
  aoFecharPrivado?: () => void;
  inicial?: ListaRegistrosPsicologia;
}) {
  const recurso = privado ? "notaPrivada" : "registroPsicologico",
    api = `/api/prontuario/${privado ? "notas-privadas" : "psicologia"}`,
    prefixo = privado ? "privada" : "psicologia";
  const fusoDispositivo = useSyncExternalStore(
    assinar,
    () => Intl.DateTimeFormat().resolvedOptions().timeZone,
    () => "",
  );
  const [documentosAbertos, setDocumentosAbertos] = useState(false);
  const [lista, setLista] = useState<ListaRegistrosPsicologia | null>(inicial ?? null),
    [registro, setRegistro] = useState<RegistroPsicologiaLido | null>(null),
    [atual, setAtual] = useState<RegistroPsicologiaLido | null>(null);
  const [form, setForm] = useState<Conteudo>(() => base(privado)),
    [modo, setModo] = useState<"novo" | "registro" | "adendo" | null>(null),
    [sujo, setSujo] = useState(false),
    [ocupado, setOcupado] = useState(false),
    [conflito, setConflito] = useState(false);
  const [erro, setErro] = useState(""),
    [aviso, setAviso] = useState(""),
    [campos, setCampos] = useState<Record<string, string>>({}),
    [dialogo, setDialogo] = useState<"finalizar" | "descartar" | "sair" | null>(null),
    [conferido, setConferido] = useState(false);
  const chave = useRef(""),
    areaRef = useRef<HTMLHeadingElement>(null),
    notasBotaoRef = useRef<HTMLButtonElement>(null),
    estavaBloqueado = useRef(bloqueadoExternamente),
    editorRef = useRef<HTMLHeadingElement>(null),
    erroRef = useRef<HTMLParagraphElement>(null),
    avisoRef = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (!privado && estavaBloqueado.current && !bloqueadoExternamente)
      notasBotaoRef.current?.focus();
    estavaBloqueado.current = bloqueadoExternamente;
  }, [privado, bloqueadoExternamente]);
  useEffect(() => {
    if (privado) areaRef.current?.focus();
  }, [privado]);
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
    if (erro) erroRef.current?.focus();
  }, [erro]);
  useEffect(() => {
    if (aviso) avisoRef.current?.focus();
  }, [aviso]);
  const data = (s: string) =>
    new Intl.DateTimeFormat("pt-BR", {
      timeZone: fuso,
      dateStyle: "short",
      timeStyle: "short",
    }).format(new Date(s));
  function limpar() {
    setErro("");
    setAviso("");
    setCampos({});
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
      setErro(e instanceof Error ? e.message : "Operação indisponível. Preserve seus campos.");
    }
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
    const d = await consultar<ListaRegistrosPsicologia>(privado, {
      tipo: "lista",
      [privado ? "registroPsicologicoId" : "prontuarioId"]: paiId,
      ...(depois ? { depois } : {}),
    });
    setLista((l) => (depois && l ? { ...d, itens: [...l.itens, ...d.itens] } : d));
  }
  function mostrar(r: RegistroPsicologiaLido) {
    setRegistro(r);
    setForm(r.conteudo);
    setModo("registro");
    setSujo(false);
    setConflito(false);
    setAtual(null);
    requestAnimationFrame(() => editorRef.current?.focus());
  }
  async function ler(id: string) {
    mostrar(await consultar<RegistroPsicologiaLido>(privado, { tipo: "registro", id }));
  }
  function novo() {
    limpar();
    setRegistro(null);
    setForm(base(privado));
    setModo("novo");
    setSujo(true);
    setConflito(false);
    setAtual(null);
    chave.current = crypto.randomUUID();
    requestAnimationFrame(() => editorRef.current?.focus());
  }
  function alterar(c: Conteudo) {
    setForm(c);
    setSujo(true);
  }
  async function salvar(e: FormEvent) {
    e.preventDefault();
    await executar(async () => {
      const conteudo = validarConteudoPsicologia(
        recurso,
        modo === "adendo" ? "adendo" : privado ? "nota" : "registro",
        form,
      );
      const comando =
        modo === "novo"
          ? {
              acao: "criar",
              [privado ? "registroPsicologicoId" : "prontuarioId"]: paiId,
              chavePedido: chave.current,
              conteudo,
            }
          : modo === "adendo"
            ? { acao: "adendo", id: registro!.id, chavePedido: chave.current, conteudo }
            : { acao: "editar", id: registro!.id, versao: registro!.versao, conteudo };
      const r = await mutacaoJson<{ id: string }>(api, "POST", comando);
      await ler(r.id);
      await listar();
      await aoAlterar();
      setAviso(
        privado
          ? "Nota privada salva e auditada, sem publicação na timeline."
          : "Registro profissional salvo e auditado.",
      );
    });
  }
  function revisar() {
    limpar();
    try {
      validarConteudoPsicologia(recurso, privado ? "nota" : "registro", form, true);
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
      await mutacaoJson(api, "POST", {
        acao: "finalizar",
        id: registro!.id,
        versao: registro!.versao,
      });
      setDialogo(null);
      await ler(registro!.id);
      await listar();
      await aoAlterar();
      setAviso(
        privado
          ? "Nota privada finalizada. Complementações exigem adendo privado."
          : "Registro profissional finalizado.",
      );
    });
  }
  function iniciarAdendo() {
    limpar();
    setForm({ formato: 1, texto: "" });
    setModo("adendo");
    setSujo(true);
    chave.current = crypto.randomUUID();
  }
  function fechar() {
    setModo(null);
    setRegistro(null);
    setForm(base(privado));
    setSujo(false);
    setConflito(false);
    setAtual(null);
    setDialogo(null);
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
    setAviso(
      manter
        ? "Versão atual carregada. Seus campos foram mantidos; confira antes de salvar."
        : "Conteúdo atual carregado por sua escolha.",
    );
  }
  async function abrirNotas() {
    if (!registro) return;
    await executar(async () => {
      const d = await consultar<ListaRegistrosPsicologia>(true, {
        tipo: "lista",
        registroPsicologicoId: registro.id,
      });
      aoAbrirNotas?.(registro.id, d);
    });
  }
  const editavel =
    modo === "novo" ||
    modo === "adendo" ||
    (registro?.estado === "rascunho" && registro.tipo !== "adendo");
  return (
    <fieldset className="area-clinica" disabled={bloqueadoExternamente}>
      <section
        className={privado ? "notas-privadas" : "psicologia-profissional"}
        aria-labelledby={`${prefixo}-titulo`}
        aria-busy={ocupado}
      >
        <div className="titulo-prontuario">
          <div>
            <p className="especialidades">
              {privado ? "Exclusivo do psicólogo autor" : "Psicologia"}
            </p>
            <h2 id={`${prefixo}-titulo`} ref={areaRef} tabIndex={-1}>
              {privado ? "Minhas notas privadas" : "Registro profissional psicológico"}
            </h2>
          </div>
          {privado && (
            <button
              type="button"
              disabled={ocupado}
              onClick={() => (sujo ? setDialogo("sair") : aoFecharPrivado?.())}
            >
              Voltar ao registro profissional
            </button>
          )}
        </div>
        <p className={privado ? "aviso-privacidade-nota" : "intro-registro-psico"}>
          {privado
            ? "Esta área é exclusiva do autor. A nota não substitui o registro profissional e não aparece na timeline, nos relatórios ou nas exportações genéricas."
            : "Registre a síntese profissional do atendimento. Notas privadas são opcionais e ficam em área separada, após a finalização deste registro."}
        </p>
        <div className="acoes-avaliacao">
          <button
            type="button"
            disabled={ocupado || sujo}
            onClick={() => void executar(() => listar())}
          >
            {privado ? "Consultar minhas notas privadas" : "Consultar registros psicológicos"}
          </button>
          <button
            type="button"
            className="primario-prontuario"
            disabled={ocupado || sujo || (privado && !!lista?.itens.length)}
            onClick={novo}
          >
            {privado ? "Nova nota privada" : "Novo registro psicológico"}
          </button>
        </div>
        {erro && (
          <p role="alert" ref={erroRef} tabIndex={-1} className="erro-prontuario">
            {erro}
          </p>
        )}
        {aviso && (
          <p role="status" ref={avisoRef} tabIndex={-1} className="sucesso-prontuario">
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
                    <strong>
                      {r.tipo === "adendo"
                        ? privado
                          ? "Adendo privado"
                          : "Adendo profissional"
                        : privado
                          ? "Nota privada"
                          : "Registro profissional"}
                    </strong>
                    <p>
                      {r.autorNome} · {data(r.criadoEm)}
                    </p>
                    <span className={`estado-avaliacao estado-avaliacao--${r.estado}`}>
                      {r.estado === "rascunho" ? "Rascunho" : "Finalizado"} · versão {r.versao}
                    </span>
                  </div>
                  <button
                    type="button"
                    disabled={ocupado || sujo}
                    onClick={() => void executar(() => ler(r.id))}
                  >
                    {privado ? "Abrir nota privada" : "Abrir registro psicológico"}
                    <span className="somente-leitor"> de {data(r.criadoEm)}</span>
                  </button>
                </li>
              ))}
            </ul>
            {!lista.itens.length && (
              <p>
                {privado
                  ? "Nenhuma nota privada nesta consulta."
                  : "Nenhum registro profissional nesta consulta."}
              </p>
            )}
            {lista.proximo && (
              <button
                type="button"
                disabled={ocupado || sujo}
                onClick={() => void executar(() => listar(lista.proximo!))}
              >
                Registros anteriores desta área
              </button>
            )}
          </>
        )}
        {modo && (
          <section className="editor-avaliacao" aria-labelledby={`${prefixo}-editor`}>
            <div className="titulo-prontuario">
              <div>
                <h3 id={`${prefixo}-editor`} ref={editorRef} tabIndex={-1}>
                  {modo === "adendo"
                    ? privado
                      ? "Novo adendo privado"
                      : "Novo adendo profissional"
                    : registro?.tipo === "adendo"
                      ? privado
                        ? "Adendo privado"
                        : "Adendo profissional"
                      : privado
                        ? "Nota do autor"
                        : "Síntese profissional"}
                </h3>
                <p>
                  {registro
                    ? `${registro.autorNome} · versão ${registro.versao} · ${registro.estado === "rascunho" ? "Rascunho" : "Finalizado"}`
                    : "Rascunho ainda não salvo"}
                </p>
                {registro?.finalizadoEm && <p>Finalizado em {data(registro.finalizadoEm)}</p>}
              </div>
              <button
                type="button"
                disabled={ocupado}
                onClick={() => (sujo ? setDialogo("descartar") : fechar())}
              >
                Fechar edição desta área
              </button>
            </div>
            {conflito && (
              <aside className="conflito-avaliacao">
                <p>
                  Seus campos foram preservados. Consulte a versão atual para comparar antes de
                  reenviar.
                </p>
                <button
                  type="button"
                  disabled={ocupado}
                  onClick={() =>
                    void executar(async () =>
                      setAtual(
                        await consultar<RegistroPsicologiaLido>(privado, {
                          tipo: "registro",
                          id: registro!.id,
                        }),
                      ),
                    )
                  }
                >
                  Consultar versão atual desta área
                </button>
                {atual && (
                  <>
                    <h4>Versão atual: {atual.versao}</h4>
                    <ResumoPsicologia conteudo={atual.conteudo} fuso={fuso} />
                    {atual.estado === "rascunho" && (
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
            {editavel ? (
              <form onSubmit={salvar}>
                <fieldset className="campos-clinicos" disabled={ocupado}>
                  {"texto" in form ? (
                    <div className="campo-avaliacao">
                      <label htmlFor={`${prefixo}-texto`}>
                        {modo === "adendo"
                          ? "Texto do adendo"
                          : privado
                            ? "Texto da nota privada"
                            : "Complementação profissional"}
                      </label>
                      <textarea
                        id={`${prefixo}-texto`}
                        value={form.texto}
                        rows={8}
                        maxLength={8000}
                        onChange={(e) => alterar({ ...form, texto: e.target.value })}
                        aria-invalid={!!campos.texto}
                        aria-describedby={`${prefixo}-texto-ajuda${campos.texto ? ` ${prefixo}-texto-erro` : ""}`}
                      />
                      <p id={`${prefixo}-texto-ajuda`} className="limite-campo-avaliacao">
                        Até 8.000 caracteres, com limite total de 24 KiB.
                      </p>
                      {campos.texto && (
                        <p id={`${prefixo}-texto-erro`} className="erro-campo-avaliacao">
                          {campos.texto}
                        </p>
                      )}
                    </div>
                  ) : (
                    <>
                      <div className="campo-avaliacao">
                        <label htmlFor="psicologia-atendimento">Data e hora do atendimento</label>
                        <input
                          id="psicologia-atendimento"
                          type="datetime-local"
                          step="0.001"
                          value={horarioLocal(form.atendimentoEm)}
                          onChange={(e) => {
                            try {
                              alterar({ ...form, atendimentoEm: horarioISO(e.target.value) });
                            } catch (err) {
                              falhar(err);
                            }
                          }}
                          aria-invalid={!!campos.atendimentoEm}
                          aria-describedby="psicologia-atendimento-ajuda"
                        />
                        <p id="psicologia-atendimento-ajuda" className="limite-campo-avaliacao">
                          Horário digitado no fuso do dispositivo: {fusoDispositivo || "carregando"}
                          . Exibição do prontuário: {fuso}.
                          {form.atendimentoEm &&
                            ` Atendimento selecionado: ${data(form.atendimentoEm)}.`}
                        </p>
                        {campos.atendimentoEm && (
                          <p className="erro-campo-avaliacao">{campos.atendimentoEm}</p>
                        )}
                      </div>
                      {(
                        Object.keys(camposProfissionais) as (keyof typeof camposProfissionais)[]
                      ).map((k) => (
                        <div className="campo-avaliacao" key={k}>
                          <label htmlFor={`psicologia-${k}`}>{camposProfissionais[k]}</label>
                          <textarea
                            id={`psicologia-${k}`}
                            value={form[k]}
                            rows={4}
                            maxLength={k === "encaminhamentos" ? 2000 : 4000}
                            onChange={(e) => alterar({ ...form, [k]: e.target.value })}
                            aria-invalid={!!campos[k]}
                            aria-describedby={campos[k] ? `psicologia-${k}-erro` : undefined}
                          />
                          {campos[k] && (
                            <p id={`psicologia-${k}-erro`} className="erro-campo-avaliacao">
                              {campos[k]}
                            </p>
                          )}
                        </div>
                      ))}
                    </>
                  )}
                  <p role="status" className="situacao-edicao">
                    {sujo ? "Há campos locais ainda não salvos." : "Versão salva carregada."}
                  </p>
                  <div className="acoes-avaliacao">
                    <button
                      type="submit"
                      className="primario-prontuario"
                      disabled={conflito || (!sujo && modo !== "novo")}
                    >
                      {modo === "adendo"
                        ? "Registrar adendo desta área"
                        : privado
                          ? "Salvar nota privada"
                          : "Salvar registro profissional"}
                    </button>
                    {registro && modo !== "adendo" && (
                      <button type="button" disabled={sujo || conflito} onClick={revisar}>
                        {privado ? "Revisar nota privada" : "Revisar registro profissional"}
                      </button>
                    )}
                  </div>
                </fieldset>
              </form>
            ) : (
              registro && (
                <>
                  <ResumoPsicologia conteudo={registro.conteudo} fuso={fuso} />
                  {!privado && registro.tipo !== "adendo" && registro.estado === "finalizado" && (
                    <DocumentosDoRegistro
                      key={registro.id}
                      registroId={registro.id}
                      recurso="registroPsicologico"
                      fuso={fuso}
                      aoBloquear={setDocumentosAbertos}
                      desabilitado={ocupado}
                    />
                  )}

                  {registro.tipo !== "adendo" && (
                    <div className="acoes-avaliacao">
                      <button type="button" disabled={ocupado} onClick={iniciarAdendo}>
                        Adicionar adendo desta área
                      </button>
                      {!privado && registro.estado === "finalizado" && (
                        <button
                          ref={notasBotaoRef}
                          type="button"
                          disabled={ocupado}
                          onClick={() => void abrirNotas()}
                        >
                          Minhas notas privadas
                        </button>
                      )}
                    </div>
                  )}
                  {registro.adendoDeId && (
                    <button
                      type="button"
                      disabled={ocupado}
                      onClick={() => void executar(() => ler(registro.adendoDeId!))}
                    >
                      Abrir original desta área
                    </button>
                  )}
                </>
              )
            )}
          </section>
        )}
        <Dialogo
          aberto={dialogo === "finalizar"}
          titulo={privado ? "Finalizar nota privada" : "Finalizar registro profissional"}
          descricao="Confira o conteúdo salvo. Depois de finalizar, somente adendos serão permitidos nesta área."
          aoFechar={() => setDialogo(null)}
        >
          {dialogo === "finalizar" && <ResumoPsicologia conteudo={form} fuso={fuso} />}
          <form onSubmit={finalizar}>
            <label className="conferencia-avaliacao">
              <input
                type="checkbox"
                checked={conferido}
                required
                disabled={ocupado}
                onChange={(e) => setConferido(e.target.checked)}
              />
              Conferi o conteúdo desta área e desejo finalizar.
            </label>
            <button type="submit" className="primario-prontuario" disabled={ocupado || !conferido}>
              Confirmar finalização desta área
            </button>
          </form>
        </Dialogo>
        <Dialogo
          aberto={dialogo === "descartar" || dialogo === "sair"}
          titulo="Descartar campos locais desta área?"
          descricao="Campos ainda não salvos serão descartados. Registros já salvos permanecem preservados."
          aoFechar={() => setDialogo(null)}
        >
          <button
            type="button"
            onClick={() => {
              const sair = dialogo === "sair";
              fechar();
              if (sair) aoFecharPrivado?.();
            }}
          >
            Descartar campos desta área e fechar
          </button>
          <button type="button" onClick={() => setDialogo(null)}>
            Continuar editando nesta área
          </button>
        </Dialogo>
      </section>
    </fieldset>
  );
}
