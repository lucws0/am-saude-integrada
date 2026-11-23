"use client";
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { createPortal } from "react-dom";
import { Dialogo } from "@/shared/ui/componentes";
import { FalhaRequisicao, mutacaoJson } from "@/shared/http/cliente";
import {
  pedidoPreviaDocumentoSchema,
  titulosDocumentos,
  type DocumentoClinico,
} from "@/modules/prontuario/domain/documentos/contratos";
import type { MetadadosPrevia } from "@/modules/prontuario/application/documentos/conferencia";
import type {
  MetadadosDocumentoEmitido,
  ModeloDocumentoDisponivel,
} from "@/modules/prontuario/application/documentos/emissao";
type Recurso = "registroPsicologico" | "fisioterapia";
type Lista = { itens: MetadadosPrevia[]; proximo: string | null };
type Identificacao = {
  clinica: string;
  paciente: string;
  emitente: string;
  conselho: string;
  registroConselho: string;
  fuso: string;
};
const api = "/api/prontuario/documentos/conferencia";
async function consultar<T>(dados: Record<string, string>): Promise<T> {
  const r = await fetch(`${api}?${new URLSearchParams(dados)}`, { cache: "no-store" }),
    j = await r.json();
  if (!r.ok) throw new FalhaRequisicao(j.erro ?? "Consulta indisponível.", r.status);
  return j;
}
export function DocumentosDoRegistro({
  registroId,
  recurso,
  fuso,
  aoBloquear,
  desabilitado = false,
}: {
  registroId: string;
  recurso: Recurso;
  fuso: string;
  aoBloquear: (v: boolean) => void;
  desabilitado?: boolean;
}) {
  const [aberto, setAberto] = useState(false),
    botao = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    aoBloquear(aberto);
    return () => aoBloquear(false);
  }, [aberto, aoBloquear]);
  function fechar() {
    setAberto(false);
    requestAnimationFrame(() => botao.current?.focus());
  }
  return (
    <>
      <button type="button" ref={botao} disabled={desabilitado} onClick={() => setAberto(true)}>
        Documentos deste atendimento
      </button>
      {aberto &&
        createPortal(
          <EditorDocumentos
            registroId={registroId}
            recurso={recurso}
            fuso={fuso}
            aoFechar={fechar}
          />,
          document.body,
        )}
    </>
  );
}
function EditorDocumentos({
  registroId,
  recurso,
  fuso,
  aoFechar,
}: {
  registroId: string;
  recurso: Recurso;
  fuso: string;
  aoFechar: () => void;
}) {
  const id = useId(),
    [form, setForm] = useState({
      modelo: "declaracao" as keyof typeof titulosDocumentos,
      finalidade: "",
      destinatario: "",
      texto: "",
    });
  const [salvo, setSalvo] = useState(JSON.stringify(form)),
    [previa, setPrevia] = useState<MetadadosPrevia | null>(null);
  const [lista, setLista] = useState<Lista | null>(null),
    [ocupado, setOcupado] = useState(false),
    [erro, setErro] = useState(""),
    [aviso, setAviso] = useState("");
  const [baixado, setBaixado] = useState(false),
    [conferi, setConferi] = useState(false),
    [descartar, setDescartar] = useState(false),
    [campos, setCampos] = useState<Record<string, string>>({});
  const erroRef = useRef<HTMLParagraphElement>(null),
    avisoRef = useRef<HTMLParagraphElement>(null),
    urls = useRef(new Set<string>());
  const [identificacao, setIdentificacao] = useState<Identificacao | null>(null);
  useEffect(() => {
    let ativo = true;
    consultar<Identificacao>({ tipo: "identificacao", recurso, registroId })
      .then((d) => {
        if (ativo) setIdentificacao(d);
      })
      .catch((e) => {
        if (ativo)
          setErro(e instanceof Error ? e.message : "Não foi possível consultar a identificação.");
      });
    return () => {
      ativo = false;
    };
  }, [recurso, registroId]);
  const [modelo, setModelo] = useState<ModeloDocumentoDisponivel | null>(null),
    [validei, setValidei] = useState(false),
    [confirmoEmissao, setConfirmoEmissao] = useState(false),
    [emitido, setEmitido] = useState<MetadadosDocumentoEmitido | null>(null);
  const sujo = JSON.stringify(form) !== salvo;
  const data = (s: string) =>
    new Intl.DateTimeFormat("pt-BR", {
      timeZone: fuso,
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
    if (!sujo) return;
    const sair = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", sair);
    return () => window.removeEventListener("beforeunload", sair);
  }, [sujo]);
  useEffect(() => {
    const atuais = urls.current;
    return () => {
      for (const url of atuais) URL.revokeObjectURL(url);
      atuais.clear();
    };
  }, []);
  async function executar(a: () => Promise<void>) {
    if (ocupado) return;
    setOcupado(true);
    setErro("");
    setAviso("");
    try {
      await a();
    } catch (e) {
      setErro(
        e instanceof Error
          ? e.message
          : "Não foi possível concluir. Preserve seus campos e tente novamente.",
      );
    } finally {
      setOcupado(false);
    }
  }
  function mudar(d: Partial<typeof form>) {
    setForm((f) => ({ ...f, ...d }));
    setConferi(false);
    setCampos({});
  }
  async function gerar(e: FormEvent) {
    e.preventDefault();
    await executar(async () => {
      if (!identificacao) throw new Error("Consulte a identificação antes de gerar o documento.");
      const r = pedidoPreviaDocumentoSchema.safeParse({ recurso, registroId, ...form });
      if (!r.success) {
        setCampos(Object.fromEntries(r.error.issues.map((i) => [i.path.join("."), i.message])));
        throw new Error("Confira os campos do documento.");
      }
      const d = await mutacaoJson<MetadadosPrevia>(api, "POST", {
        acao: "criar",
        ...r.data,
        ...(previa && previa.modelo === form.modelo ? { anteriorId: previa.id } : {}),
      });
      setPrevia(d);
      setModelo(null);
      setEmitido(null);
      setValidei(false);
      setConfirmoEmissao(false);
      setSalvo(JSON.stringify(form));
      setBaixado(false);
      setConferi(false);
      setAviso(`Prévia da versão ${d.versao} preparada. Baixe o PDF para conferir os dados.`);
    });
  }
  async function baixar() {
    if (!previa) return;
    await executar(async () => {
      const r = await fetch(`${api}?${new URLSearchParams({ tipo: "pdf", id: previa.id })}`, {
        cache: "no-store",
      });
      if (!r.ok) {
        const j = await r.json();
        throw new FalhaRequisicao(j.erro ?? "PDF indisponível.", r.status);
      }
      const blob = await r.blob();
      if (blob.type !== "application/pdf") throw new Error("Resposta inválida ao baixar o PDF.");
      if (!crypto.subtle) throw new Error("Use uma conexão segura para conferir o arquivo.");
      const bytes = await blob.arrayBuffer(),
        digest = await crypto.subtle.digest("SHA-256", bytes);
      const hash = [...new Uint8Array(digest)].map((n) => n.toString(16).padStart(2, "0")).join("");
      if (hash !== previa.hashPdf)
        throw new Error(
          "O arquivo não corresponde à versão selecionada. Tente consultar novamente.",
        );
      const url = URL.createObjectURL(blob);
      urls.current.add(url);
      const a = document.createElement("a");
      a.href = url;
      a.download = `previa-v${previa.versao}-nao-emitida.pdf`;
      document.body.append(a);
      a.click();
      a.remove();
      setTimeout(() => {
        URL.revokeObjectURL(url);
        urls.current.delete(url);
      }, 1000);
      setBaixado(true);
      setAviso("Download iniciado. Abra o PDF, confira os dados e confirme esta versão.");
    });
  }
  async function confirmar() {
    if (!previa || sujo || !baixado || !conferi) return;
    await executar(async () => {
      const r = await mutacaoJson<MetadadosPrevia>(api, "POST", {
        acao: "confirmar",
        id: previa.id,
        hashPdf: previa.hashPdf,
        conferi: true,
      });
      setPrevia(r);
      setAviso("Conferência registrada. Esta prévia ainda não é um documento emitido.");
    });
  }
  async function listar(depois?: string) {
    await executar(async () => {
      const r = await consultar<Lista>({
        tipo: "lista",
        recurso,
        registroId,
        ...(depois ? { depois } : {}),
      });
      setLista((l) => (depois && l ? { itens: [...l.itens, ...r.itens], proximo: r.proximo } : r));
    });
  }
  async function abrir(r: MetadadosPrevia) {
    if (sujo) return;
    await executar(async () => {
      const d = await consultar<{ previa: MetadadosPrevia; documento: DocumentoClinico }>({
        tipo: "conteudo",
        id: r.id,
      });
      const f = {
        modelo: d.documento.modelo,
        finalidade: d.documento.finalidade,
        destinatario: d.documento.destinatario,
        texto: d.documento.texto,
      };
      setForm(f);
      setSalvo(JSON.stringify(f));
      setPrevia(d.previa);
      setModelo(null);
      setEmitido(null);
      setValidei(false);
      setConfirmoEmissao(false);
      setBaixado(false);
      setConferi(false);
      setAviso(
        `Versão ${r.versao} carregada. Revise o PDF antes de confirmar; alterações exigem nova versão.`,
      );
    });
  }
  async function modeloEmissao() {
    if (!previa) return;
    await executar(async () => {
      const r = await fetch(
          `/api/prontuario/documentos/emissao?${new URLSearchParams({ tipo: "modelo", previaId: previa.id })}`,
          { cache: "no-store" },
        ),
        d = await r.json();
      if (!r.ok) throw new FalhaRequisicao(d.erro ?? "Modelo indisponível.", r.status);
      setModelo(d);
      setValidei(false);
      const c = await fetch(
          `/api/prontuario/documentos/emissao?${new URLSearchParams({ tipo: "por_previa", previaId: previa.id })}`,
          { cache: "no-store" },
        ),
        j = await c.json();
      if (!c.ok) throw new FalhaRequisicao(j.erro ?? "Emissão indisponível.", c.status);
      setEmitido(j);
    });
  }
  async function validarModelo() {
    if (!previa || !modelo || !validei) return;
    await executar(async () => {
      setModelo(
        await mutacaoJson<ModeloDocumentoDisponivel>("/api/prontuario/documentos/emissao", "POST", {
          acao: "validar_modelo",
          previaId: previa.id,
          hashModelo: modelo.hashModelo,
          conferi: true,
        }),
      );
      setAviso("Validação do modelo registrada para seu cadastro profissional.");
    });
  }
  async function emitir() {
    if (!previa || !modelo?.validado || !confirmoEmissao || sujo) return;
    await executar(async () => {
      setEmitido(
        await mutacaoJson<MetadadosDocumentoEmitido>("/api/prontuario/documentos/emissao", "POST", {
          acao: "emitir",
          previaId: previa.id,
          hashPdf: previa.hashPdf,
          confirmoEmissao: true,
        }),
      );
      setAviso("Documento emitido e preservado. Baixe a cópia para entrega ao destinatário.");
    });
  }
  async function baixarEmitido() {
    if (!emitido) return;
    await executar(async () => {
      const r = await fetch(
        `/api/prontuario/documentos/emissao?${new URLSearchParams({ tipo: "pdf", id: emitido.id })}`,
        { cache: "no-store" },
      );
      if (!r.ok) {
        const j = await r.json();
        throw new FalhaRequisicao(j.erro ?? "Documento indisponível.", r.status);
      }
      const b = await r.blob(),
        digest = await crypto.subtle.digest("SHA-256", await b.arrayBuffer());
      if (
        [...new Uint8Array(digest)].map((n) => n.toString(16).padStart(2, "0")).join("") !==
        emitido.hashPdf
      )
        throw new Error("O arquivo não corresponde ao documento emitido.");
      const url = URL.createObjectURL(b);
      urls.current.add(url);
      const a = document.createElement("a");
      a.href = url;
      a.download = "documento-profissional.pdf";
      document.body.append(a);
      a.click();
      a.remove();
      setTimeout(() => {
        URL.revokeObjectURL(url);
        urls.current.delete(url);
      }, 1000);
      setAviso("Download da cópia emitida iniciado.");
    });
  }
  function fechar() {
    if (ocupado) return;
    if (sujo) setDescartar(true);
    else aoFechar();
  }
  return (
    <>
      <Dialogo
        aberto
        titulo="Documentos do atendimento"
        descricao="Prepare e confira uma prévia em PDF. Texto é informado nesta área; notas privadas não são copiadas automaticamente."
        aoFechar={fechar}
      >
        <div className="documentos-clinicos" aria-busy={ocupado}>
          <p className="aviso-acesso-clinico">
            Prévia não emitida · sem assinatura digital. A emissão depende da validação do modelo
            pelo profissional.
          </p>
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
          {identificacao ? (
            <dl className="identificacao-documento">
              <div>
                <dt>Paciente</dt>
                <dd>{identificacao.paciente}</dd>
              </div>
              <div>
                <dt>Emitente</dt>
                <dd>
                  {identificacao.emitente} · {identificacao.conselho}{" "}
                  {identificacao.registroConselho}
                </dd>
              </div>
            </dl>
          ) : (
            <button
              type="button"
              disabled={ocupado}
              onClick={() =>
                void executar(async () => {
                  setIdentificacao(
                    await consultar<Identificacao>({ tipo: "identificacao", recurso, registroId }),
                  );
                })
              }
            >
              Consultar identificação do documento
            </button>
          )}
          <details className="conteudo-documento" open={!previa || sujo}>
            <summary>
              {previa ? "Alterar conteúdo para uma nova versão" : "Preparar conteúdo do documento"}
            </summary>
            <form onSubmit={gerar}>
              <fieldset className="campos-clinicos" disabled={ocupado || !identificacao}>
                <legend>Conteúdo do documento</legend>
                <label htmlFor={`${id}-modelo`}>Modelo do documento</label>
                <select
                  id={`${id}-modelo`}
                  value={form.modelo}
                  onChange={(e) => mudar({ modelo: e.target.value as typeof form.modelo })}
                >
                  {Object.entries(titulosDocumentos).map(([k, v]) => (
                    <option key={k} value={k}>
                      {v}
                    </option>
                  ))}
                </select>
                <label htmlFor={`${id}-finalidade`}>Finalidade do documento</label>
                <input
                  id={`${id}-finalidade`}
                  value={form.finalidade}
                  maxLength={300}
                  onChange={(e) => mudar({ finalidade: e.target.value })}
                  aria-invalid={!!campos.finalidade}
                  aria-describedby={campos.finalidade ? `${id}-finalidade-erro` : undefined}
                />
                {campos.finalidade && (
                  <p id={`${id}-finalidade-erro`} className="erro-campo-avaliacao">
                    {campos.finalidade}
                  </p>
                )}
                <label htmlFor={`${id}-destinatario`}>Destinatário do documento</label>
                <input
                  id={`${id}-destinatario`}
                  value={form.destinatario}
                  maxLength={200}
                  onChange={(e) => mudar({ destinatario: e.target.value })}
                  aria-invalid={!!campos.destinatario}
                  aria-describedby={campos.destinatario ? `${id}-destinatario-erro` : undefined}
                />
                {campos.destinatario && (
                  <p id={`${id}-destinatario-erro`} className="erro-campo-avaliacao">
                    {campos.destinatario}
                  </p>
                )}
                <label htmlFor={`${id}-texto`}>Texto do documento</label>
                <textarea
                  id={`${id}-texto`}
                  value={form.texto}
                  rows={8}
                  maxLength={16000}
                  onChange={(e) => mudar({ texto: e.target.value })}
                  aria-invalid={!!campos.texto}
                  aria-describedby={`${id}-ajuda${campos.texto ? ` ${id}-texto-erro` : ""}`}
                />
                <p id={`${id}-ajuda`}>
                  Até 16.000 caracteres. Paciente, emitente, conselho e data são preenchidos pelo
                  sistema.
                </p>
                {campos.texto && (
                  <p id={`${id}-texto-erro`} className="erro-campo-avaliacao">
                    {campos.texto}
                  </p>
                )}
                <p role="status">
                  {sujo
                    ? "Há alterações locais; gere outra versão antes de conferir."
                    : "Campos sem alterações locais."}
                </p>
                <button type="submit" className={previa ? undefined : "primario-prontuario"}>
                  {previa ? "Gerar nova versão da prévia" : "Gerar prévia para conferência"}
                </button>
              </fieldset>
            </form>
          </details>
          {previa && (
            <section className="revisao-documento" aria-label="Versão selecionada">
              <h3>
                {titulosDocumentos[previa.modelo as keyof typeof titulosDocumentos]} · versão{" "}
                {previa.versao}
              </h3>
              <p>
                {previa.estado === "conferida"
                  ? "Conferida, ainda não emitida"
                  : "Aguardando conferência"}
              </p>
              <p>
                Prazo: {data(previa.expiraEm)} ({fuso}). Depois desse horário, gere uma nova versão.
              </p>
              <button type="button" disabled={ocupado || sujo} onClick={() => void baixar()}>
                Baixar prévia desta versão
              </button>
              {previa.estado === "conferida" ? (
                <p className="situacao-documento-conferido">
                  Conferida em {data(previa.conferidaEm!)}. Alterações exigem uma nova versão.
                </p>
              ) : (
                <>
                  <label className="conferencia-avaliacao">
                    <input
                      type="checkbox"
                      disabled={ocupado || sujo || !baixado || previa.estado === "conferida"}
                      checked={conferi}
                      onChange={(e) => setConferi(e.target.checked)}
                    />
                    Li o PDF desta versão e conferi os dados.
                  </label>
                  <button
                    type="button"
                    className="primario-prontuario"
                    disabled={
                      ocupado || sujo || !baixado || !conferi || previa.estado === "conferida"
                    }
                    onClick={() => void confirmar()}
                  >
                    Confirmar conferência da versão
                  </button>
                </>
              )}
            </section>
          )}
          {previa?.estado === "conferida" && (
            <section className="revisao-documento" aria-label="Emissão profissional">
              <h3>Emissão do documento</h3>
              <p>
                A emissão preserva o texto e a data do documento conferido. Não aplica assinatura
                digital.
              </p>
              <button type="button" disabled={ocupado || sujo} onClick={() => void modeloEmissao()}>
                Consultar modelo e emissão desta versão
              </button>
              {modelo && (
                <>
                  <p>
                    {modelo.titulo} · modelo versão {modelo.versao}
                  </p>
                  <ul>
                    {modelo.campos.map((c) => (
                      <li key={c}>{c}</li>
                    ))}
                  </ul>
                  <p>{modelo.aviso}</p>
                  {!modelo.validado ? (
                    <>
                      <label className="conferencia-avaliacao">
                        <input
                          type="checkbox"
                          checked={validei}
                          disabled={ocupado}
                          onChange={(e) => setValidei(e.target.checked)}
                        />
                        Revisei o modelo e confirmei sua adequação ao meu exercício profissional.
                      </label>
                      <button
                        type="button"
                        disabled={ocupado || !validei}
                        onClick={() => void validarModelo()}
                      >
                        Registrar validação profissional do modelo
                      </button>
                    </>
                  ) : (
                    <p>Modelo validado pelo profissional deste atendimento.</p>
                  )}
                  {emitido?.estado === "emitido" ? (
                    <>
                      <p>Documento emitido em {data(emitido.emitidoEm!)}.</p>
                      <button type="button" disabled={ocupado} onClick={() => void baixarEmitido()}>
                        Baixar documento emitido
                      </button>
                    </>
                  ) : (
                    <>
                      <label className="conferencia-avaliacao">
                        <input
                          type="checkbox"
                          checked={confirmoEmissao}
                          disabled={ocupado || sujo || !modelo.validado}
                          onChange={(e) => setConfirmoEmissao(e.target.checked)}
                        />
                        Confirmo a emissão do documento desta versão conferida.
                      </label>
                      <button
                        type="button"
                        className="primario-prontuario"
                        disabled={ocupado || sujo || !modelo.validado || !confirmoEmissao}
                        onClick={() => void emitir()}
                      >
                        {emitido ? "Retomar emissão desta versão" : "Emitir documento conferido"}
                      </button>
                    </>
                  )}
                </>
              )}
            </section>
          )}
          <section aria-label="Histórico de prévias">
            <h3>Versões deste atendimento</h3>
            <button type="button" disabled={ocupado} onClick={() => void listar()}>
              Consultar versões de documentos
            </button>
            {lista && !lista.itens.length && <p>Nenhuma prévia neste atendimento.</p>}
            {lista && (
              <ul className="lista-prontuarios">
                {lista.itens.map((r) => (
                  <li key={r.id}>
                    <p>
                      {titulosDocumentos[r.modelo as keyof typeof titulosDocumentos]} · versão{" "}
                      {r.versao} ·{" "}
                      {r.estado === "conferida"
                        ? "Conferida"
                        : r.estado === "pronta"
                          ? "Aguardando conferência"
                          : "Preparação incompleta"}
                    </p>
                    <button
                      type="button"
                      disabled={ocupado || sujo || r.estado === "preparando"}
                      onClick={() => void abrir(r)}
                    >
                      Revisar versão {r.versao}
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {lista?.proximo && (
              <button type="button" disabled={ocupado} onClick={() => void listar(lista.proximo!)}>
                Versões anteriores
              </button>
            )}
          </section>
          <button type="button" disabled={ocupado} onClick={fechar}>
            Fechar documentos
          </button>
        </div>
      </Dialogo>
      <Dialogo
        aberto={descartar}
        titulo="Descartar alterações do documento?"
        descricao="As alterações locais serão descartadas. Versões já gravadas permanecem preservadas."
        aoFechar={() => setDescartar(false)}
      >
        <button type="button" onClick={() => setDescartar(false)}>
          Continuar revisando o documento
        </button>
        <button type="button" onClick={aoFechar}>
          Descartar alterações e fechar documentos
        </button>
      </Dialogo>
    </>
  );
}
