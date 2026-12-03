"use client";
import { useEffect, useState, type FormEvent } from "react";
import type { VinculosPaciente } from "@/modules/pacientes/application/vinculos";
import { FINALIDADES, vinculoMutacaoSchema } from "@/modules/pacientes/domain/vinculos";
import { Botao, Dialogo, Selo } from "@/shared/ui/componentes";
import { mutacaoJson } from "@/shared/http/cliente";
type Tipo = "vinculo" | "decisao" | "revogacao";
const rotulos: Record<string, string> = {
  profissionalId: "Profissional habilitado",
  iniciaEm: "Início do vínculo",
  encerraEm: "Fim previsto",
  finalidade: "Finalidade da decisão",
  estado: "Decisão informada",
  termoCodigo: "Código do termo",
  termoVersao: "Versão do termo",
  termoTexto: "Texto da versão apresentada",
  baseLegalReferencia: "Referência da base legal",
  signatario: "Quem manifestou a decisão?",
  responsavelId: "Responsável signatário",
  evidenciaReferencia: "Referência da evidência conferida",
  ocorridoEm: "Data e hora da manifestação",
  motivo: "Motivo administrativo do encerramento",
};
const estados: Record<string, string> = {
  ciencia: "Ciência registrada",
  aceite: "Aceito",
  recusa: "Recusado",
  revogacao: "Revogado",
};
const dataHora = (v: string) =>
  new Intl.DateTimeFormat("pt-BR", {
    dateStyle: "short",
    timeStyle: "short",
    timeZone: "America/Maceio",
  }).format(new Date(v));
const agoraLocal = () => {
  const d = new Date();
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
};
const iso = (v: string) =>
  v && Number.isFinite(new Date(v).getTime()) ? new Date(v).toISOString() : v;
export function Vinculos({
  pacienteId,
  podeEditar,
  aoEditar,
  aoAtualizar,
}: {
  pacienteId: string;
  podeEditar: boolean;
  aoEditar: (aberto: boolean) => void;
  aoAtualizar: () => Promise<void>;
}) {
  const [dados, setDados] = useState<VinculosPaciente | null>(null);
  const [erro, setErro] = useState("");
  const [campoErro, setCampoErro] = useState("");
  const [ocupado, setOcupado] = useState(false);
  const [tipo, setTipo] = useState<Tipo | null>(null);
  const [confirmacao, setConfirmacao] = useState<string | null>(null);
  const [profissionais, setProfissionais] = useState<{ id: string; nome: string }[]>([]);
  const [proximoProfissional, setProximoProfissional] = useState<string | null>(null);
  const [responsaveis, setResponsaveis] = useState<{ id: string; nome: string; ativo: boolean }[]>(
    [],
  );
  const [form, setForm] = useState<Record<string, string>>({});
  const [motivo, setMotivo] = useState("");
  const [paginas, setPaginas] = useState<{ depoisVinculo?: string; depoisConsentimento?: string }>(
    {},
  );
  const url = `/api/pacientes/${pacienteId}/vinculos`;
  useEffect(() => {
    const controller = new AbortController();
    fetch(url, { cache: "no-store", signal: controller.signal })
      .then(async (r) => {
        const d = await r.json();
        if (!r.ok) throw new Error(d.erro);
        setDados(d);
      })
      .catch((e) => {
        if (!controller.signal.aborted)
          setErro(e instanceof Error ? e.message : "Não foi possível carregar vínculos.");
      });
    return () => controller.abort();
  }, [url]);
  const focar = () =>
    requestAnimationFrame(() => document.getElementById("vinc-form-titulo")?.focus());
  function fechar() {
    setTipo(null);
    setErro("");
    setCampoErro("");
    aoEditar(false);
  }
  async function carregarProfissionais(depois?: string) {
    const d = await mutacaoJson<{ itens: typeof profissionais; depois: string | null }>(
      `${url}/profissionais`,
      "POST",
      depois ? { depois } : {},
    );
    setProfissionais((a) => (depois ? [...a, ...d.itens] : d.itens));
    setProximoProfissional(d.depois);
  }
  async function abrir(t: Tipo, id = "") {
    setErro("");
    setTipo(t);
    setCampoErro("");
    aoEditar(true);
    setOcupado(true);
    setForm({
      profissionalId: "",
      iniciaEm: agoraLocal(),
      encerraEm: "",
      finalidade: "assistencia",
      estado: "",
      termoCodigo: "",
      termoVersao: "",
      termoTexto: "",
      baseLegalReferencia: "",
      signatario: "paciente",
      responsavelId: "",
      evidenciaReferencia: "",
      ocorridoEm: agoraLocal(),
      id,
    });
    try {
      if (t === "vinculo") await carregarProfissionais();
      else {
        const r = await fetch(`/api/pacientes/${pacienteId}/complementos`, { cache: "no-store" });
        const d = await r.json();
        if (!r.ok) throw new Error(d.erro);
        setResponsaveis(d.responsaveis.filter((a: { ativo: boolean }) => a.ativo));
      }
    } catch (e) {
      setErro(e instanceof Error ? e.message : "Não foi possível abrir o formulário.");
    } finally {
      setOcupado(false);
      focar();
    }
  }
  async function paginar(proxima: typeof paginas) {
    setOcupado(true);
    setErro("");
    try {
      const r = await fetch(
        `${url}?${new URLSearchParams(Object.fromEntries(Object.entries(proxima).filter(([, valor]) => valor !== undefined)) as Record<string, string>)}`,
        { cache: "no-store" },
      );
      const d = await r.json();
      if (!r.ok) throw new Error(d.erro);
      setDados(d);
      setPaginas(proxima);
    } catch (e) {
      setErro(e instanceof Error ? e.message : "Não foi possível carregar o histórico.");
    } finally {
      setOcupado(false);
    }
  }
  async function gravar(entrada: unknown) {
    const validado = vinculoMutacaoSchema.safeParse(entrada);
    if (!validado.success) {
      const issue = validado.error.issues[0];
      const campo = String(issue.path.at(-1) ?? "");
      setCampoErro(campo);
      setErro(
        `Confira “${rotulos[campo] ?? "Dados do registro"}”. ${issue.code === "custom" ? issue.message : "Preencha um valor válido antes de salvar."}`,
      );
      requestAnimationFrame(() =>
        (document.getElementById(`vinc-${campo}`) ?? document.getElementById("vinc-erro"))?.focus(),
      );
      return;
    }
    setOcupado(true);
    setErro("");
    try {
      await mutacaoJson(url, "PATCH", entrada);
      setConfirmacao(null);
      fechar();
      await aoAtualizar();
    } catch (e) {
      setErro(e instanceof Error ? e.message : "Não foi possível salvar.");
      setConfirmacao(null);
      if (confirmacao) aoEditar(false);
      requestAnimationFrame(() => document.getElementById("vinc-erro")?.focus());
    } finally {
      setOcupado(false);
    }
  }
  async function salvar(e: FormEvent) {
    e.preventDefault();
    if (!dados) return;
    const assinatura = {
      signatario: form.signatario,
      responsavelId: form.signatario === "responsavel" ? form.responsavelId : null,
      evidenciaReferencia: form.evidenciaReferencia,
      ocorridoEm: iso(form.ocorridoEm),
    };
    const entrada =
      tipo === "vinculo"
        ? {
            acao: "criar_vinculo",
            profissionalId: form.profissionalId,
            iniciaEm: iso(form.iniciaEm),
            encerraEm: form.encerraEm ? iso(form.encerraEm) : null,
          }
        : tipo === "revogacao"
          ? { acao: "revogar_consentimento", id: form.id, ...assinatura }
          : {
              acao: "registrar_decisao",
              dados: {
                ...assinatura,
                finalidade: form.finalidade,
                estado: form.estado,
                termoCodigo: form.termoCodigo,
                termoVersao: form.termoVersao,
                termoTexto: form.termoTexto,
                baseLegalReferencia: form.baseLegalReferencia,
              },
            };
    await gravar({ ...entrada, versao: dados.versao });
  }
  function campo(nome: string, label: string, type = "text", maxLength = 200) {
    return (
      <div className="campo-paciente" key={nome}>
        <label htmlFor={`vinc-${nome}`}>{label}</label>
        <input
          id={`vinc-${nome}`}
          aria-invalid={campoErro === nome}
          aria-describedby={campoErro === nome ? "vinc-erro" : undefined}
          value={form[nome] ?? ""}
          type={type}
          maxLength={maxLength}
          onChange={(e) => setForm({ ...form, [nome]: e.target.value })}
          required={nome !== "encerraEm"}
        />
      </div>
    );
  }
  return (
    <section className="apoio-paciente" aria-labelledby="vinc-titulo" aria-busy={ocupado}>
      <h3 id="vinc-titulo">Vínculos e consentimentos</h3>
      {erro && (
        <p className="aviso-apoio" role="alert" id="vinc-erro" tabIndex={-1}>
          {erro}{" "}
          <Botao aparencia="discreto" disabled={ocupado} onClick={() => paginar({})}>
            Recarregar histórico
          </Botao>
        </p>
      )}
      {!dados && !erro && <p role="status">Carregando vínculos e decisões…</p>}
      {dados && !tipo && (
        <>
          <div className="titulo-apoio">
            <h4>Profissionais do paciente</h4>
            {podeEditar && (
              <Botao aparencia="discreto" disabled={ocupado} onClick={() => abrir("vinculo")}>
                Vincular profissional
              </Botao>
            )}
          </div>
          <p className="vazio-apoio">
            A vigência controla o acesso do profissional. O fim do intervalo é exclusivo.
          </p>
          {!dados.vinculos.length && <p className="vazio-apoio">Nenhum vínculo nesta página.</p>}
          <ul className="lista-apoio">
            {dados.vinculos.map((v) => {
              const vigente =
                v.ativo && v.iniciaEm <= dados.agora && (!v.encerraEm || v.encerraEm > dados.agora);
              return (
                <li key={v.id}>
                  <strong>{v.profissional.nome}</strong>
                  <span>Início: {dataHora(v.iniciaEm)}</span>
                  <span>
                    Fim previsto: {v.encerraEm ? dataHora(v.encerraEm) : "Sem data definida"}
                  </span>
                  <Selo tom={vigente ? "sucesso" : "neutro"}>
                    {!v.ativo
                      ? "Encerrado"
                      : vigente
                        ? "Vigente"
                        : v.iniciaEm > dados.agora
                          ? "Futuro"
                          : "Prazo encerrado"}
                  </Selo>
                  {!v.profissional.ativo && <span>Profissional inativo: acesso bloqueado.</span>}
                  {v.encerradoEm && (
                    <span>
                      Encerramento registrado: {dataHora(v.encerradoEm)} · {v.motivoEncerramento}
                    </span>
                  )}
                  {podeEditar && v.ativo && (
                    <Botao
                      aparencia="discreto"
                      disabled={ocupado}
                      onClick={() => {
                        setMotivo("");
                        setConfirmacao(v.id);
                        aoEditar(true);
                      }}
                    >
                      Encerrar vínculo
                    </Botao>
                  )}
                </li>
              );
            })}
          </ul>
          <div className="acoes-paciente">
            {paginas.depoisVinculo && (
              <Botao
                aparencia="discreto"
                disabled={ocupado}
                onClick={() => paginar({ ...paginas, depoisVinculo: undefined })}
              >
                Início dos vínculos
              </Botao>
            )}
            {dados.proximoVinculo && (
              <Botao
                aparencia="secundario"
                disabled={ocupado}
                onClick={() => paginar({ ...paginas, depoisVinculo: dados.proximoVinculo! })}
              >
                Mais vínculos
              </Botao>
            )}
          </div>
          <div className="titulo-apoio">
            <h4>Decisões por finalidade</h4>
            {podeEditar && (
              <Botao aparencia="discreto" disabled={ocupado} onClick={() => abrir("decisao")}>
                Registrar decisão
              </Botao>
            )}
          </div>
          <p className="vazio-apoio">
            Ciência do aviso, assistência e comunicações são escolhas separadas. Revogar não exclui
            registros nem encerra vínculos automaticamente.
          </p>
          {!dados.atuais.length && (
            <p className="vazio-apoio">
              Nenhuma decisão registrada. Ausência de registro não equivale a aceite.
            </p>
          )}
          <ul className="lista-apoio">
            {dados.atuais.map((c) => (
              <li key={c.id}>
                <strong>{FINALIDADES[c.finalidade as keyof typeof FINALIDADES]}</strong>
                <Selo tom={c.estado === "aceite" || c.estado === "ciencia" ? "sucesso" : "aviso"}>
                  {estados[c.estado]}
                </Selo>
                <span>
                  {c.termoCodigo} · versão {c.termoVersao} · {dataHora(c.ocorridoEm)}
                </span>
                {podeEditar && c.estado === "aceite" && (
                  <Botao
                    aparencia="discreto"
                    disabled={ocupado}
                    onClick={() => abrir("revogacao", c.id)}
                  >
                    Registrar revogação
                  </Botao>
                )}
              </li>
            ))}
          </ul>
          <h4>Histórico de decisões</h4>
          <ul className="lista-apoio">
            {dados.consentimentos.map((c) => (
              <li key={c.id}>
                <strong>
                  {FINALIDADES[c.finalidade as keyof typeof FINALIDADES]} · {estados[c.estado]}
                </strong>
                <span>
                  {c.signatarioNome} · {c.signatario === "paciente" ? "Paciente" : "Responsável"}
                </span>
                <span>
                  Decisão: {dataHora(c.ocorridoEm)} · Registro: {dataHora(c.registradoEm)}
                </span>
                <details>
                  <summary>
                    Termo e evidência · {c.termoCodigo} v{c.termoVersao}
                  </summary>
                  <p className="termo-conteudo">{c.termoTexto}</p>
                  <p>Referência da base legal: {c.baseLegalReferencia}</p>
                  <p>Evidência: {c.evidenciaReferencia}</p>
                  <p className="hash-termo">SHA-256: {c.termoHash}</p>
                </details>
              </li>
            ))}
          </ul>
          <div className="acoes-paciente">
            {paginas.depoisConsentimento && (
              <Botao
                aparencia="discreto"
                disabled={ocupado}
                onClick={() => paginar({ ...paginas, depoisConsentimento: undefined })}
              >
                Início das decisões
              </Botao>
            )}
            {dados.proximoConsentimento && (
              <Botao
                aparencia="secundario"
                disabled={ocupado}
                onClick={() =>
                  paginar({ ...paginas, depoisConsentimento: dados.proximoConsentimento! })
                }
              >
                Mais decisões
              </Botao>
            )}
          </div>
        </>
      )}
      {dados && tipo && (
        <form className="form-apoio" onSubmit={salvar}>
          <h4 id="vinc-form-titulo" tabIndex={-1}>
            {tipo === "vinculo"
              ? "Novo vínculo assistencial"
              : tipo === "revogacao"
                ? "Revogar aceite vigente"
                : "Nova decisão documentada"}
          </h4>
          <fieldset disabled={ocupado} className="vinc-campos">
            <legend className="sr-only">Dados do registro</legend>
            {tipo === "vinculo" ? (
              <>
                <div className="campo-paciente">
                  <label htmlFor="vinc-profissionalId">Profissional habilitado</label>
                  <select
                    id="vinc-profissionalId"
                    required
                    value={form.profissionalId}
                    onChange={(e) => setForm({ ...form, profissionalId: e.target.value })}
                  >
                    <option value="">Selecione um profissional</option>
                    {profissionais.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.nome}
                      </option>
                    ))}
                  </select>
                </div>
                {!profissionais.length && (
                  <p className="vazio-apoio">
                    Nenhum profissional elegível. Um administrador deve cadastrar a habilitação e o
                    registro do conselho na tela Equipe; a conta também precisa estar ativa.
                  </p>
                )}
                {proximoProfissional && (
                  <Botao
                    aparencia="discreto"
                    onClick={async () => {
                      setOcupado(true);
                      try {
                        await carregarProfissionais(proximoProfissional);
                      } catch {
                        setErro("Não foi possível carregar mais profissionais.");
                      } finally {
                        setOcupado(false);
                      }
                    }}
                  >
                    Carregar mais profissionais
                  </Botao>
                )}
                {campo("iniciaEm", "Início do vínculo", "datetime-local")}
                {campo("encerraEm", "Fim previsto (opcional)", "datetime-local")}
                <p className="vazio-apoio">
                  Horários no fuso do seu dispositivo. Vínculos futuros liberam acesso apenas quando
                  a vigência começar.
                </p>
              </>
            ) : (
              <>
                {tipo === "decisao" && (
                  <>
                    <div className="campo-paciente">
                      <label htmlFor="vinc-finalidade">Finalidade da decisão</label>
                      <select
                        id="vinc-finalidade"
                        value={form.finalidade}
                        onChange={(e) =>
                          setForm({
                            ...form,
                            finalidade: e.target.value,
                            estado: "",
                          })
                        }
                      >
                        {Object.entries(FINALIDADES).map(([id, nome]) => (
                          <option key={id} value={id}>
                            {nome}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="campo-paciente">
                      <label htmlFor="vinc-estado">Decisão informada</label>
                      <select
                        id="vinc-estado"
                        required
                        aria-invalid={campoErro === "estado"}
                        aria-describedby={campoErro === "estado" ? "vinc-erro" : undefined}
                        value={form.estado}
                        onChange={(e) => setForm({ ...form, estado: e.target.value })}
                      >
                        <option value="">Selecione a decisão informada</option>
                        <option value={form.finalidade === "ciencia_aviso" ? "ciencia" : "aceite"}>
                          {form.finalidade === "ciencia_aviso" ? "Ciência" : "Aceite"}
                        </option>
                        <option value="recusa">Recusa</option>
                      </select>
                    </div>
                    {campo("termoCodigo", "Código do termo", "text", 60)}
                    {campo("termoVersao", "Versão do termo", "text", 40)}
                    <div className="campo-paciente campo-amplo">
                      <label htmlFor="vinc-termoTexto">Texto da versão apresentada</label>
                      <textarea
                        id="vinc-termoTexto"
                        aria-invalid={campoErro === "termoTexto"}
                        aria-describedby={campoErro === "termoTexto" ? "vinc-erro" : undefined}
                        rows={6}
                        required
                        minLength={20}
                        maxLength={3000}
                        value={form.termoTexto}
                        onChange={(e) => setForm({ ...form, termoTexto: e.target.value })}
                      />
                    </div>
                    {campo("baseLegalReferencia", "Referência da base legal validada")}
                    <p className="vazio-apoio">
                      Use o termo homologado para esta finalidade. Não inclua relatos clínicos. O
                      registro não valida juridicamente o conteúdo.
                    </p>
                  </>
                )}
                {tipo === "revogacao" && (
                  <p className="aviso-apoio">
                    A revogação será um novo registro ligado ao aceite. O termo anterior e as
                    obrigações de guarda serão preservados.
                  </p>
                )}
                <div className="campo-paciente">
                  <label htmlFor="vinc-signatario">Quem manifestou a decisão?</label>
                  <select
                    id="vinc-signatario"
                    value={form.signatario}
                    onChange={(e) => setForm({ ...form, signatario: e.target.value })}
                  >
                    <option value="paciente">Paciente</option>
                    <option value="responsavel">Responsável legal conferido</option>
                  </select>
                </div>
                {form.signatario === "responsavel" && (
                  <div className="campo-paciente">
                    <label htmlFor="vinc-responsavelId">Responsável signatário</label>
                    <select
                      id="vinc-responsavelId"
                      required
                      value={form.responsavelId}
                      onChange={(e) => setForm({ ...form, responsavelId: e.target.value })}
                    >
                      <option value="">Selecione um responsável</option>
                      {responsaveis.map((r) => (
                        <option key={r.id} value={r.id}>
                          {r.nome}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
                {campo("ocorridoEm", "Data e hora da manifestação", "datetime-local")}
                {campo("evidenciaReferencia", "Referência da evidência conferida")}
                <p className="vazio-apoio">
                  Registre a referência de documento ou manifestação conferida, sem inserir links
                  públicos ou dados clínicos. Esta tela não coleta assinatura eletrônica.
                </p>
              </>
            )}
            <div className="acoes-paciente">
              <Botao type="submit" disabled={ocupado}>
                {ocupado ? "Salvando…" : "Salvar vínculo ou decisão"}
              </Botao>
              <Botao aparencia="discreto" disabled={ocupado} onClick={fechar}>
                Cancelar registro
              </Botao>
            </div>
          </fieldset>
        </form>
      )}
      <Dialogo
        aberto={Boolean(confirmacao)}
        titulo="Encerrar vínculo assistencial?"
        descricao="O profissional perderá o acesso por este vínculo nas próximas requisições. O histórico será preservado."
        aoFechar={() => {
          if (!ocupado) {
            setConfirmacao(null);
            aoEditar(false);
          }
        }}
      >
        <div className="campo-paciente">
          <label htmlFor="vinc-motivo">Motivo administrativo do encerramento</label>
          <input
            id="vinc-motivo"
            maxLength={200}
            value={motivo}
            disabled={ocupado}
            onChange={(e) => setMotivo(e.target.value)}
          />
        </div>
        <div className="acoes-paciente">
          <Botao
            aparencia="secundario"
            disabled={ocupado}
            onClick={() => {
              setConfirmacao(null);
              aoEditar(false);
            }}
          >
            Voltar
          </Botao>
          <Botao
            disabled={ocupado || motivo.trim().length < 5}
            onClick={() =>
              gravar({ acao: "encerrar_vinculo", id: confirmacao, motivo, versao: dados?.versao })
            }
          >
            Confirmar encerramento
          </Botao>
        </div>
      </Dialogo>
    </section>
  );
}
