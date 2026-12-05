"use client";
import { useSyncExternalStore, useRef, useState, type FormEvent } from "react";
import { FalhaRequisicao, mutacaoJson } from "@/shared/http/cliente";
import type { PreviaSerie } from "@/modules/agenda/application/recorrencia";
import { Botao, Selo } from "@/shared/ui/componentes";
type Tipo = "paciente" | "profissional" | "servico" | "sala";
type Pagina = {
  itens: { id: string; nome: string }[];
  depois: string | null;
};
const semMudancas = () => () => {};
function limiteSerie(primeiraData: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(primeiraData)) return "2099-12-31";
  const dia = new Date(`${primeiraData}T00:00:00Z`);
  if (Number.isNaN(dia.getTime())) return "2099-12-31";
  dia.setUTCDate(dia.getUTCDate() + 366);
  return dia.toISOString().slice(0, 10) < "2099-12-31"
    ? dia.toISOString().slice(0, 10)
    : "2099-12-31";
}
export function NovoAgendamento({
  inicial,
  admin,
  profissionalId,
  fusoClinica,
}: {
  inicial: Record<Exclude<Tipo, "profissional">, Pagina>;
  admin: boolean;
  profissionalId: string | null;
  fusoClinica: string;
}) {
  const fuso = useSyncExternalStore(
    semMudancas,
    () => Intl.DateTimeFormat().resolvedOptions().timeZone,
    () => "",
  );
  const [listas, setListas] = useState<Record<Tipo, Pagina>>({
    ...inicial,
    profissional: { itens: [], depois: null },
  });
  const [form, setForm] = useState({
    paciente: "",
    profissional: "",
    servico: "",
    sala: "",
    modalidade: "presencial",
    inicio: "",
    duracao: "",
    link: "",
    motivo: "",
  });
  const [ocupado, setOcupado] = useState(false),
    [erro, setErro] = useState(""),
    [campos, setCampos] = useState<Record<string, string>>({}),
    [concluido, setConcluido] = useState<{ id: string; inicio: string; fim: string } | null>(null);
  const [repetir, setRepetir] = useState(false);
  const [regra, setRegra] = useState({ intervaloSemanas: "1", quantidade: "10", ate: "" });
  const [previa, setPrevia] = useState<PreviaSerie | null>(null);
  const [serieConcluida, setSerieConcluida] = useState<string | null>(null);
  const painelPrevia = useRef<HTMLElement>(null);
  const pedidoSerie = useRef<Record<string, unknown> | null>(null);
  const [url, setUrl] = useState("");
  const chave = useRef<string | null>(null),
    alerta = useRef<HTMLParagraphElement>(null),
    sucesso = useRef<HTMLElement>(null);
  const errosDatas: Record<string, string> = {};
  const primeiraData = form.inicio.slice(0, 10);
  if (repetir && primeiraData && (primeiraData < "1900-01-01" || primeiraData > "2099-12-31"))
    errosDatas["regra.primeiraData"] = "Escolha uma primeira data entre 1900 e 2099.";
  if (form.inicio.length >= 16) {
    if (repetir) {
      const partes = new Intl.DateTimeFormat("en-US", {
        timeZone: fusoClinica,
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        hourCycle: "h23",
      }).formatToParts(new Date());
      const parte = (tipo: string) => partes.find((p) => p.type === tipo)?.value ?? "";
      const agoraClinica = `${parte("year")}-${parte("month")}-${parte("day")}T${parte("hour")}:${parte("minute")}`;
      if (form.inicio <= agoraClinica && !errosDatas["regra.primeiraData"])
        errosDatas["regra.primeiraData"] =
          "Escolha uma primeira sessão futura no horário da clínica.";
    } else if (new Date(form.inicio) <= new Date()) {
      errosDatas.inicio = "Escolha uma data e horário futuros para a sessão.";
    }
  }
  if (repetir && primeiraData && regra.ate) {
    if (regra.ate > limiteSerie(primeiraData) || regra.ate < primeiraData)
      errosDatas["regra.ate"] =
        `Escolha uma data final entre ${primeiraData.split("-").reverse().join("/")} e ${limiteSerie(primeiraData).split("-").reverse().join("/")}.`;
  }
  const errosCampo = { ...campos, ...errosDatas };
  function falhar(e: unknown) {
    setCampos(e instanceof FalhaRequisicao ? (e.campos ?? {}) : {});
    setErro(e instanceof Error ? e.message : "Não foi possível concluir. Tente novamente.");
    setTimeout(() => alerta.current?.focus(), 0);
  }
  async function opcoes(
    tipo: Tipo,
    pacienteId = form.paciente,
    mais = false,
    profissionalId = form.profissional,
    modalidade = form.modalidade,
  ) {
    setOcupado(true);
    setErro("");
    try {
      const r = await mutacaoJson<Pagina>("/api/agenda/sessoes/opcoes", "POST", {
        tipo,
        ...(tipo === "profissional" ? { pacienteId } : {}),
        ...(tipo === "servico" ? { pacienteId, profissionalId, modalidade } : {}),
        ...(mais && listas[tipo].depois ? { depois: listas[tipo].depois } : {}),
      });
      setListas((l) => ({
        ...l,
        [tipo]: { ...r, itens: mais ? [...l[tipo].itens, ...r.itens] : r.itens },
      }));
    } catch (e) {
      falhar(e);
    } finally {
      setOcupado(false);
    }
  }
  async function enviar(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (Object.keys(errosDatas).length) {
      setCampos(errosDatas);
      setErro("Corrija os campos indicados antes de continuar.");
      setTimeout(() => alerta.current?.focus(), 0);
      return;
    }
    setOcupado(true);
    setErro("");
    setCampos({});
    try {
      if (repetir) {
        chave.current ??= crypto.randomUUID();
        const dados = {
          chavePedido: chave.current,
          pacienteId: form.paciente,
          profissionalId: form.profissional,
          servicoId: form.servico,
          modalidade: form.modalidade,
          ...(form.duracao ? { duracaoMin: Number(form.duracao) } : {}),
          ...(form.modalidade === "online"
            ? { linkTeleatendimento: form.link }
            : { salaId: form.sala }),
          ...(form.motivo ? { motivoExcecao: form.motivo } : {}),
          regra: {
            primeiraData: form.inicio.slice(0, 10),
            horario: form.inicio.slice(11, 16),
            intervaloSemanas: Number(regra.intervaloSemanas),
            quantidade: Number(regra.quantidade),
            ate: regra.ate,
          },
        };
        const p = await mutacaoJson<PreviaSerie>("/api/agenda/series/previa", "POST", dados);
        pedidoSerie.current = dados;
        setPrevia(p);
        setTimeout(() => painelPrevia.current?.focus(), 0);
        return;
      }
      const inicio = new Date(form.inicio).toISOString();
      chave.current ??= crypto.randomUUID();
      const r = await mutacaoJson<{ id: string }>("/api/agenda/sessoes", "POST", {
        chavePedido: chave.current,
        pacienteId: form.paciente,
        profissionalId: form.profissional,
        servicoId: form.servico,
        modalidade: form.modalidade,
        inicio,
        ...(form.duracao ? { duracaoMin: Number(form.duracao) } : {}),
        ...(form.modalidade === "online"
          ? { linkTeleatendimento: form.link }
          : { salaId: form.sala }),
        ...(form.motivo ? { motivoExcecao: form.motivo } : {}),
      });
      const resposta = await fetch(`/api/agenda/sessoes/${r.id}`, { cache: "no-store" });
      if (!resposta.ok)
        throw new Error("Agendamento recebido. Repita o envio para consultar a confirmação.");
      setConcluido(await resposta.json());
      setTimeout(() => sucesso.current?.focus(), 0);
    } catch (e) {
      falhar(e);
    } finally {
      setOcupado(false);
    }
  }
  const rotulos: Record<Tipo, string> = {
    paciente: "Paciente",
    profissional: "Profissional",
    servico: "Serviço",
    sala: "Sala",
  };
  function selecionar(tipo: Tipo, valor: string) {
    setForm((f) => ({
      ...f,
      [tipo]: valor,
      ...(tipo === "paciente" ? { profissional: "", servico: "" } : {}),
      ...(tipo === "profissional" ? { servico: "" } : {}),
    }));
    chave.current = null;
    if (tipo === "paciente") {
      setListas((l) => ({
        ...l,
        profissional: { itens: [], depois: null },
        servico: { itens: [], depois: null },
      }));
      if (valor) void opcoes("profissional", valor);
    } else if (tipo === "profissional") {
      setListas((l) => ({ ...l, servico: { itens: [], depois: null } }));
      if (valor) void opcoes("servico", form.paciente, false, valor);
    }
  }
  function carregarMais(tipo: Tipo) {
    void opcoes(tipo, form.paciente, true);
  }
  function selecao(tipo: Tipo) {
    const campo = `${tipo}Id`;
    const semOpcoes =
      listas[tipo].itens.length === 0 &&
      !(tipo === "profissional" && !form.paciente) &&
      !(tipo === "servico" && !form.profissional);
    const descricao = [
      errosCampo[campo] ? `${tipo}-erro` : null,
      semOpcoes ? `${tipo}-ajuda` : null,
    ]
      .filter(Boolean)
      .join(" ");
    return (
      <div className="campo-paciente">
        <label htmlFor={tipo}>{rotulos[tipo]} *</label>
        <select
          id={tipo}
          required
          aria-invalid={Boolean(errosCampo[campo])}
          aria-describedby={descricao || undefined}
          value={form[tipo]}
          disabled={
            ocupado ||
            (tipo === "profissional" && !form.paciente) ||
            (tipo === "servico" && !form.profissional)
          }
          onChange={(e) => selecionar(tipo, e.target.value)}
        >
          <option value="">
            {tipo === "profissional" && !form.paciente
              ? "Selecione primeiro o paciente"
              : tipo === "servico" && !form.profissional
                ? "Selecione primeiro o profissional"
                : "Selecione uma opção"}
          </option>
          {listas[tipo].itens.map((i) => (
            <option key={i.id} value={i.id}>
              {i.nome}
            </option>
          ))}
        </select>
        {errosCampo[campo] && (
          <p id={`${tipo}-erro`} className="erro-campo-agendamento">
            {errosCampo[campo]}
          </p>
        )}
        {semOpcoes && (
          <p id={`${tipo}-ajuda`} className="ajuda-agendamento">
            {tipo === "profissional"
              ? "É necessário vínculo assistencial ativo com um profissional da equipe."
              : tipo === "servico"
                ? "Nenhum serviço ativo disponível nesta modalidade. Confira o cadastro do serviço."
                : `Nenhum cadastro ativo disponível. Confira ${rotulos[tipo].toLowerCase()} antes de agendar.`}
          </p>
        )}
        {listas[tipo].depois && (
          <Botao aparencia="discreto" disabled={ocupado} onClick={() => carregarMais(tipo)}>
            Carregar mais opções de {rotulos[tipo].toLowerCase()}
          </Botao>
        )}
      </div>
    );
  }
  return (
    <div className="novo-agendamento">
      {erro && (
        <p role="alert" tabIndex={-1} ref={alerta} className="erro-agendamento">
          {erro}
        </p>
      )}
      {serieConcluida ? (
        <section
          className="painel-paciente"
          ref={sucesso}
          tabIndex={-1}
          aria-labelledby="serie-sucesso"
        >
          <Selo tom="sucesso">Série agendada</Selo>
          <h2 id="serie-sucesso">{previa?.itens.length} sessões reservadas</h2>
          <p>
            Todos os horários da prévia foram reservados no fuso {fusoClinica} e registrados no
            histórico do paciente.
          </p>
          <a href="/agenda">Consultar agenda</a>
          <a href={`/agenda/series/${serieConcluida}`}>Revisar série semanal</a>
          <Botao
            onClick={() => {
              setSerieConcluida(null);
              setPrevia(null);
              pedidoSerie.current = null;
              chave.current = null;
            }}
          >
            Agendar outra série
          </Botao>
        </section>
      ) : concluido ? (
        <section
          className="painel-paciente"
          ref={sucesso}
          tabIndex={-1}
          aria-labelledby="sucesso-agendamento"
        >
          <Selo tom="sucesso">Agendado</Selo>
          <h2 id="sucesso-agendamento">Sessão reservada</h2>
          <p>
            {new Date(concluido.inicio).toLocaleString("pt-BR")} até{" "}
            {new Date(concluido.fim).toLocaleTimeString("pt-BR", {
              hour: "2-digit",
              minute: "2-digit",
            })}
          </p>
          <dl className="resumo-agendamento">
            <dt>Paciente</dt>
            <dd>{listas.paciente.itens.find((i) => i.id === form.paciente)?.nome}</dd>
            <dt>Profissional</dt>
            <dd>{listas.profissional.itens.find((i) => i.id === form.profissional)?.nome}</dd>
            <dt>Serviço</dt>
            <dd>{listas.servico.itens.find((i) => i.id === form.servico)?.nome}</dd>
            <dt>Modalidade</dt>
            <dd>{form.modalidade === "online" ? "Online" : "Presencial"}</dd>
          </dl>
          <p>O horário foi reservado e registrado no histórico do paciente.</p>
          {form.modalidade === "online" && (
            <>
              <p>O profissional responsável pode consultar o link do teleatendimento.</p>
              {profissionalId === form.profissional && (
                <Botao
                  disabled={ocupado}
                  aparencia="secundario"
                  onClick={async () => {
                    setOcupado(true);
                    setErro("");
                    try {
                      const r = await fetch(`/api/agenda/sessoes/${concluido.id}/teleatendimento`, {
                        cache: "no-store",
                      });
                      if (!r.ok)
                        throw new Error(
                          "Consulta do link restrita ao profissional responsável com vínculo ativo.",
                        );
                      setUrl((await r.json()).url);
                    } catch (e) {
                      falhar(e);
                    } finally {
                      setOcupado(false);
                    }
                  }}
                >
                  Consultar link da sessão
                </Botao>
              )}
              {url && (
                <a
                  href={url}
                  target="_blank"
                  rel="noopener noreferrer"
                  referrerPolicy="no-referrer"
                >
                  Abrir sala online
                </a>
              )}
            </>
          )}
          <Botao
            onClick={() => {
              setConcluido(null);
              setUrl("");
              setErro("");
              chave.current = null;
              setForm((f) => ({ ...f, inicio: "", link: "", motivo: "" }));
            }}
          >
            Agendar outra sessão
          </Botao>
        </section>
      ) : (
        <form
          onSubmit={enviar}
          aria-busy={ocupado || !fuso}
          onChange={() => {
            chave.current = null;
            setPrevia(null);
            pedidoSerie.current = null;
            setCampos({});
            setErro("");
          }}
        >
          <fieldset disabled={ocupado || !fuso} className="painel-paciente etapa-agendamento">
            <legend>1. Paciente e atendimento</legend>
            <p>Campos com * são obrigatórios.</p>
            <div className="grade-agendamento">
              {selecao("paciente")}
              {selecao("profissional")}
              {selecao("servico")}
              <div className="campo-paciente">
                <label htmlFor="modalidade">Modalidade *</label>
                <select
                  id="modalidade"
                  value={form.modalidade}
                  onChange={(e) => {
                    const modalidade = e.target.value;
                    setForm((f) => ({ ...f, modalidade, sala: "", link: "", servico: "" }));
                    setListas((l) => ({ ...l, servico: { itens: [], depois: null } }));
                    if (form.profissional)
                      void opcoes("servico", form.paciente, false, form.profissional, modalidade);
                  }}
                >
                  <option value="presencial">Presencial</option>
                  <option value="online">Online</option>
                </select>
              </div>
              {form.modalidade === "presencial" ? (
                selecao("sala")
              ) : (
                <div className="campo-paciente">
                  <label htmlFor="link">Link HTTPS da sala *</label>
                  <input
                    id="link"
                    type="url"
                    required
                    maxLength={2048}
                    autoComplete="off"
                    value={form.link}
                    aria-invalid={Boolean(errosCampo.linkTeleatendimento)}
                    onChange={(e) => setForm((f) => ({ ...f, link: e.target.value }))}
                    aria-describedby={`link-ajuda${errosCampo.linkTeleatendimento ? " link-erro" : ""}`}
                  />
                  {errosCampo.linkTeleatendimento && (
                    <p id="link-erro" className="erro-campo-agendamento">
                      {errosCampo.linkTeleatendimento}
                    </p>
                  )}
                  <p id="link-ajuda" className="ajuda-agendamento">
                    Use https:// e evite credenciais no endereço. O link ficará protegido.
                  </p>
                </div>
              )}
            </div>
          </fieldset>
          <fieldset disabled={ocupado || !fuso} className="painel-paciente etapa-agendamento">
            <legend>2. Data e horário</legend>
            <p id="horario-ajuda" className="ajuda-agendamento">
              {repetir
                ? `Horário da clínica: ${fusoClinica}. Todas as repetições mantêm este horário local.`
                : `Horário do dispositivo: ${fuso}. A disponibilidade é validada no fuso da clínica.`}
            </p>
            <label className="opcao-recorrencia" htmlFor="repetir">
              <input
                id="repetir"
                type="checkbox"
                checked={repetir}
                onChange={(e) => setRepetir(e.target.checked)}
              />
              Repetir semanalmente
            </label>
            <div className="grade-agendamento">
              <div className="campo-paciente">
                <label htmlFor="inicio">{repetir ? "Primeira sessão *" : "Início *"}</label>
                <input
                  id="inicio"
                  type="datetime-local"
                  aria-describedby={`horario-ajuda${errosCampo[repetir ? "regra.primeiraData" : "inicio"] ? " inicio-erro" : ""}`}
                  aria-invalid={Boolean(errosCampo[repetir ? "regra.primeiraData" : "inicio"])}
                  required
                  value={form.inicio}
                  onChange={(e) => setForm((f) => ({ ...f, inicio: e.target.value }))}
                />
                {errosCampo[repetir ? "regra.primeiraData" : "inicio"] && (
                  <p id="inicio-erro" className="erro-campo-agendamento">
                    {errosCampo[repetir ? "regra.primeiraData" : "inicio"]}
                  </p>
                )}
              </div>
              <div className="campo-paciente">
                <label htmlFor="duracao">Duração em minutos</label>
                <input
                  id="duracao"
                  type="number"
                  min={5}
                  max={240}
                  step={1}
                  value={form.duracao}
                  aria-invalid={Boolean(errosCampo.duracaoMin)}
                  onChange={(e) => setForm((f) => ({ ...f, duracao: e.target.value }))}
                  aria-describedby={`duracao-ajuda${errosCampo.duracaoMin ? " duracao-erro" : ""}`}
                />
                {errosCampo.duracaoMin && (
                  <p id="duracao-erro" className="erro-campo-agendamento">
                    {errosCampo.duracaoMin}
                  </p>
                )}
                <p id="duracao-ajuda" className="ajuda-agendamento">
                  Em branco, usa a duração padrão do serviço.
                </p>
              </div>
              {repetir && (
                <>
                  <div className="campo-paciente">
                    <label htmlFor="intervalo-semanas">A cada quantas semanas? *</label>
                    <input
                      id="intervalo-semanas"
                      type="number"
                      required
                      min={1}
                      max={12}
                      value={regra.intervaloSemanas}
                      aria-invalid={Boolean(errosCampo["regra.intervaloSemanas"])}
                      aria-describedby={
                        errosCampo["regra.intervaloSemanas"] ? "intervalo-erro" : undefined
                      }
                      onChange={(e) =>
                        setRegra((r) => ({ ...r, intervaloSemanas: e.target.value }))
                      }
                    />
                    {errosCampo["regra.intervaloSemanas"] && (
                      <p id="intervalo-erro" className="erro-campo-agendamento">
                        {errosCampo["regra.intervaloSemanas"]}
                      </p>
                    )}
                  </div>
                  <div className="campo-paciente">
                    <label htmlFor="quantidade">Máximo de sessões *</label>
                    <input
                      id="quantidade"
                      type="number"
                      required
                      min={1}
                      max={52}
                      value={regra.quantidade}
                      aria-invalid={Boolean(errosCampo["regra.quantidade"])}
                      aria-describedby={
                        errosCampo["regra.quantidade"] ? "quantidade-erro" : undefined
                      }
                      onChange={(e) => setRegra((r) => ({ ...r, quantidade: e.target.value }))}
                    />
                    {errosCampo["regra.quantidade"] && (
                      <p id="quantidade-erro" className="erro-campo-agendamento">
                        {errosCampo["regra.quantidade"]}
                      </p>
                    )}
                  </div>
                  <div className="campo-paciente">
                    <label htmlFor="ate">Não agendar após *</label>
                    <input
                      id="ate"
                      type="date"
                      required
                      min={form.inicio.slice(0, 10)}
                      max={limiteSerie(primeiraData)}
                      value={regra.ate}
                      aria-invalid={Boolean(errosCampo["regra.ate"])}
                      onChange={(e) => setRegra((r) => ({ ...r, ate: e.target.value }))}
                      aria-describedby={`termino-ajuda${errosCampo["regra.ate"] ? " ate-erro" : ""}`}
                    />
                    {errosCampo["regra.ate"] && (
                      <p id="ate-erro" className="erro-campo-agendamento">
                        {errosCampo["regra.ate"]}
                      </p>
                    )}
                    <p id="termino-ajuda" className="ajuda-agendamento">
                      A série termina ao atingir a quantidade ou esta data, o que ocorrer primeiro.
                      Limite de 366 dias.
                    </p>
                  </div>
                </>
              )}
              {admin && (
                <div className="campo-paciente">
                  <label htmlFor="motivo">Justificativa para horário excepcional</label>
                  <textarea
                    id="motivo"
                    minLength={10}
                    maxLength={200}
                    value={form.motivo}
                    aria-invalid={Boolean(errosCampo.motivoExcecao)}
                    aria-describedby={errosCampo.motivoExcecao ? "motivo-erro" : undefined}
                    onChange={(e) => setForm((f) => ({ ...f, motivo: e.target.value }))}
                  />
                  {errosCampo.motivoExcecao && (
                    <p id="motivo-erro" className="erro-campo-agendamento">
                      {errosCampo.motivoExcecao}
                    </p>
                  )}
                  <p className="ajuda-agendamento">
                    Preencha apenas para autorizar horário fora da disponibilidade.
                  </p>
                </div>
              )}
            </div>
          </fieldset>
          <div className="acoes-agendamento">
            <p>A confirmação verifica conflitos de paciente, profissional e sala.</p>
            <Botao type="submit" disabled={ocupado || !fuso}>
              {ocupado
                ? "Conferindo…"
                : repetir
                  ? "Gerar prévia da série"
                  : "Confirmar agendamento"}
            </Botao>
          </div>
        </form>
      )}
      {previa && !serieConcluida && (
        <section
          className="painel-paciente previa-recorrencia"
          ref={painelPrevia}
          tabIndex={-1}
          aria-labelledby="titulo-previa"
          aria-describedby="resumo-previa"
        >
          <Selo tom={previa.podeCriar ? "sucesso" : "aviso"}>
            {previa.podeCriar ? "Sem impedimentos nesta consulta" : "Impedimentos encontrados"}
          </Selo>
          <h2 id="titulo-previa">Prévia: {previa.itens.length} sessões</h2>
          <p id="resumo-previa">
            Fuso: {previa.fusoHorario}.{" "}
            {previa.podeCriar
              ? "Revise as datas antes de reservar o lote."
              : "Há impedimentos. Ajuste os dados e gere outra prévia; nenhum horário foi reservado."}
          </p>
          <ol className="datas-recorrencia" tabIndex={0} aria-label="Datas da série">
            {previa.itens.map((i) => (
              <li
                key={i.identidadeOriginal}
                className={i.impedimento ? "data-recorrencia--impedida" : undefined}
              >
                <strong>
                  {new Date(i.inicio).toLocaleString("pt-BR", {
                    timeZone: previa.fusoHorario,
                    weekday: "long",
                    day: "2-digit",
                    month: "2-digit",
                    year: "numeric",
                    hour: "2-digit",
                    minute: "2-digit",
                  })}
                </strong>
                <span>{i.impedimento ? i.impedimento.mensagem : "Disponível nesta consulta"}</span>
              </li>
            ))}
          </ol>
          <p>
            Os horários serão conferidos novamente ao confirmar. Um único conflito impede o lote
            inteiro.
          </p>
          <Botao
            disabled={ocupado || !previa.podeCriar}
            onClick={async () => {
              if (!pedidoSerie.current) return;
              setOcupado(true);
              setErro("");
              try {
                const criada = await mutacaoJson<{ id: string }>("/api/agenda/series", "POST", {
                  dados: pedidoSerie.current,
                  assinaturaPrevia: previa.assinaturaPrevia,
                });
                setSerieConcluida(criada.id);
                pedidoSerie.current = null;
                setTimeout(() => sucesso.current?.focus(), 0);
              } catch (e) {
                falhar(e);
              } finally {
                setOcupado(false);
              }
            }}
          >
            {ocupado ? "Reservando…" : `Confirmar ${previa.itens.length} sessões`}
          </Botao>
        </section>
      )}
    </div>
  );
}
