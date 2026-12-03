"use client";
import { useEffect, useRef, useState, type FormEvent } from "react";
import type { ListaPacientes, PacienteDetalhe } from "@/modules/pacientes/application/pacientes";
import { criarPacienteSchema, cpfValido, ehAnonimizado } from "@/modules/pacientes/domain/paciente";
import { Botao, Dialogo, Painel, Selo } from "@/shared/ui/componentes";
import { useNotificacoes } from "@/shared/ui/notificacoes/Notificacoes";
import { FalhaRequisicao, mutacaoJson } from "@/shared/http/cliente";
import { dataCivil, dataValida, menorDeIdade } from "@/modules/pacientes/domain/datas";
import { ArquivosHistorico } from "./arquivos-historico";
import { Vinculos } from "./vinculos";
import { Complementos } from "./complementos";
import { CamposResponsavel, CamposExcecao, responsavelVazio } from "./campos-apoio";

const campos = [
  "nome",
  "nomeSocial",
  "nascimento",
  "documento",
  "telefone",
  "email",
  "logradouro",
  "numero",
  "complemento",
  "bairro",
  "cidade",
  "uf",
  "cep",
] as const;
type Campo = (typeof campos)[number];
type Formulario = Record<Campo, string>;
const vazio = Object.fromEntries(campos.map((c) => [c, ""])) as Formulario;
const dataBr = (s: string) => s.split("-").reverse().join("/");
function telefoneBr(s: string | null) {
  if (!s) return "Não informado";
  const nacional = s.startsWith("+55") ? s.slice(3) : s;
  const prefixo = s.startsWith("+55") ? "+55 " : "";
  return /^\d{10,11}$/.test(nacional)
    ? prefixo + nacional.replace(/(\d{2})(\d{4,5})(\d{4})/, "($1) $2-$3")
    : s;
}
const cpfBr = (s: string | null) =>
  s ? s.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, "$1.$2.$3-$4") : "Não informado";
const rotulos: Record<Campo, string> = {
  nome: "Nome completo",
  nomeSocial: "Nome social",
  nascimento: "Data de nascimento",
  documento: "CPF (opcional)",
  telefone: "Telefone",
  email: "E-mail",
  logradouro: "Logradouro",
  numero: "Número",
  complemento: "Complemento",
  bairro: "Bairro",
  cidade: "Cidade",
  uf: "UF",
  cep: "CEP",
};

export function Pacientes({
  inicial,
  podeEditar,
  podeAutorizarExcecao = false,
  abrirNovo = false,
}: {
  inicial: ListaPacientes;
  podeEditar: boolean;
  podeAutorizarExcecao?: boolean;
  abrirNovo?: boolean;
}) {
  const [lista, setLista] = useState(inicial),
    [termo, setTermo] = useState(""),
    [situacao, setSituacao] = useState("ativo");
  const [aplicado, setAplicado] = useState({ termo: "", situacao: "ativo" });
  const [paciente, setPaciente] = useState<PacienteDetalhe | null>(null),
    [modo, setModo] = useState<"novo" | "editar" | "detalhe" | null>(() =>
      abrirNovo && podeEditar ? "novo" : null,
    );
  const [form, setForm] = useState<Formulario>(vazio),
    [erros, setErros] = useState<Record<string, string>>({});
  const [responsavelInicial, setResponsavelInicial] = useState(() =>
    responsavelVazio(dataCivil(new Date())),
  );
  const [excecaoInicial, setExcecaoInicial] = useState({ justificativa: "", reavaliarEm: "" });
  const [usarExcecao, setUsarExcecao] = useState(false),
    [editandoComplementos, setEditandoComplementos] = useState(false);
  const [editandoVinculos, setEditandoVinculos] = useState(false);
  const hoje = dataCivil(new Date());
  const menorNovo =
    modo === "novo" &&
    dataValida(form.nascimento) &&
    form.nascimento <= hoje &&
    menorDeIdade(form.nascimento, hoje);
  const { notificar } = useNotificacoes();
  const [erro, setErro] = useState(""),
    [erroLista, setErroLista] = useState("");
  const [ocupado, setOcupado] = useState(false),
    [buscando, setBuscando] = useState(false),
    [abrindo, setAbrindo] = useState(false);
  const [duplicado, setDuplicado] = useState(false),
    [confirmarDuplicidade, setConfirmarDuplicidade] = useState(false),
    [dialogo, setDialogo] = useState(false);
  const titulo = useRef<HTMLHeadingElement>(null),
    alerta = useRef<HTMLParagraphElement>(null);
  const consultaId = useRef(0);
  const buscaId = useRef(0);
  useEffect(() => {
    if (!abrirNovo || modo !== "novo") return;
    // O shell foca o h1 na troca de rota; o segundo quadro garante que o campo venha depois.
    let segundo: number | undefined;
    const primeiro = requestAnimationFrame(() => {
      segundo = requestAnimationFrame(() => document.getElementById("pac-nome")?.focus());
    });
    return () => {
      cancelAnimationFrame(primeiro);
      if (segundo !== undefined) cancelAnimationFrame(segundo);
    };
  }, [abrirNovo, modo]);
  async function buscar(evento?: FormEvent, depois?: string | null, filtros = { termo, situacao }) {
    evento?.preventDefault();
    const atual = ++buscaId.current;
    setBuscando(true);
    setErroLista("");
    try {
      const resultado = await mutacaoJson<ListaPacientes>("/api/pacientes/busca", "POST", {
        ...filtros,
        ...(depois ? { depois } : {}),
      });
      if (atual !== buscaId.current) return;
      setLista((anterior) =>
        depois
          ? {
              pacientes: [...anterior.pacientes, ...resultado.pacientes],
              proximo: resultado.proximo,
            }
          : resultado,
      );
      setAplicado(filtros);
    } catch (e) {
      if (atual === buscaId.current)
        setErroLista(e instanceof Error ? e.message : "Não foi possível buscar. Tente novamente.");
    } finally {
      if (atual === buscaId.current) setBuscando(false);
    }
  }
  async function abrir(id: string) {
    const atual = ++consultaId.current;
    setAbrindo(true);
    setModo(null);
    setPaciente(null);
    setErro("");
    try {
      const resposta = await fetch(`/api/pacientes/${id}`, { cache: "no-store" });
      const dados = await resposta.json();
      if (!resposta.ok) throw new Error(dados.erro);
      if (atual !== consultaId.current) return;
      setPaciente(dados.paciente);
      setModo("detalhe");
      requestAnimationFrame(() => titulo.current?.focus());
    } catch (e) {
      if (atual === consultaId.current)
        setErro(e instanceof Error ? e.message : "Não foi possível abrir o cadastro.");
    } finally {
      if (atual === consultaId.current) setAbrindo(false);
    }
  }
  function editar(novo = false) {
    if (paciente && ehAnonimizado(paciente)) return;
    ++consultaId.current;
    setAbrindo(false);
    setErro("");
    setErros({});
    setDuplicado(false);
    setConfirmarDuplicidade(false);
    setResponsavelInicial(responsavelVazio(hoje));
    setExcecaoInicial({ justificativa: "", reavaliarEm: "" });
    setUsarExcecao(false);
    setForm(
      novo || !paciente
        ? { ...vazio }
        : (Object.fromEntries(campos.map((c) => [c, paciente[c] ?? ""])) as Formulario),
    );
    if (novo) setPaciente(null);
    setModo(novo ? "novo" : "editar");
    requestAnimationFrame(() => document.getElementById("pac-nome")?.focus());
  }
  function registrarErro(e: unknown) {
    setErro(e instanceof Error ? e.message : "Não foi possível salvar. Tente novamente.");
    if (e instanceof FalhaRequisicao) {
      setErros(e.campos ?? {});
      if (e.codigo === "DUPLICIDADE_POSSIVEL") setDuplicado(true);
    }
    requestAnimationFrame(() => alerta.current?.focus());
  }
  async function salvar(evento: FormEvent) {
    evento.preventDefault();
    setErro("");
    setErros({});
    const dados = {
      ...form,
      confirmarDuplicidade,
      ...(menorNovo
        ? usarExcecao && podeAutorizarExcecao
          ? { excecaoInicial }
          : { responsavelInicial }
        : {}),
    };
    const validado = criarPacienteSchema.safeParse(dados);
    if (!validado.success) {
      const novos = Object.fromEntries(
        validado.error.issues.map((i) => [i.path.map(String).join("."), i.message]),
      );
      setErros(novos);
      const caminho = validado.error.issues[0].path.map(String);
      if (caminho.length > 1) setErro(validado.error.issues[0].message);
      const destino =
        caminho[0] === "responsavelInicial"
          ? `inicial-responsavel-${caminho[1]}`
          : caminho[0] === "excecaoInicial"
            ? `inicial-excecao-${caminho[1]}`
            : `pac-${caminho[0]}`;
      requestAnimationFrame(() => document.getElementById(destino)?.focus());
      return;
    }
    setOcupado(true);
    try {
      const r = await mutacaoJson<{ paciente: PacienteDetalhe }>(
        modo === "novo" ? "/api/pacientes" : `/api/pacientes/${paciente!.id}`,
        modo === "novo" ? "POST" : "PATCH",
        { ...dados, ...(modo === "editar" ? { versao: paciente!.versao } : {}) },
      );
      setPaciente(r.paciente);
      setModo("detalhe");
      notificar(modo === "novo" ? "Paciente cadastrado." : "Cadastro atualizado.");
      await buscar(undefined, null, aplicado);
      requestAnimationFrame(() => titulo.current?.focus());
    } catch (e) {
      registrarErro(e);
    } finally {
      setOcupado(false);
    }
  }
  async function arquivar() {
    if (!paciente || ehAnonimizado(paciente)) return;
    setOcupado(true);
    setErro("");
    try {
      const arquivar = paciente.situacao === "ativo";
      const r = await mutacaoJson<{ paciente: PacienteDetalhe }>(
        `/api/pacientes/${paciente.id}/arquivamento`,
        "POST",
        { versao: paciente.versao, arquivar },
      );
      setPaciente(r.paciente);
      notificar(
        arquivar ? "Paciente arquivado. O histórico foi preservado." : "Cadastro reativado.",
      );
      setDialogo(false);
      await buscar(undefined, null, aplicado);
    } catch (e) {
      setDialogo(false);
      registrarErro(e);
    } finally {
      setOcupado(false);
    }
  }
  function campo(c: Campo) {
    return (
      <div
        className={`campo-paciente ${c === "logradouro" || c === "nome" || c === "nomeSocial" ? "campo-amplo" : ""}`}
        key={c}
      >
        <label htmlFor={`pac-${c}`}>
          {rotulos[c]}
          {["nome", "nascimento"].includes(c) && <span aria-hidden="true"> *</span>}
        </label>
        <input
          id={`pac-${c}`}
          name={c}
          value={form[c]}
          required={c === "nome" || c === "nascimento"}
          maxLength={
            c === "documento"
              ? 14
              : c === "uf"
                ? 2
                : c === "nascimento"
                  ? undefined
                  : c === "telefone"
                    ? 24
                    : c === "cep"
                      ? 9
                      : 150
          }
          type={
            c === "nascimento"
              ? "date"
              : c === "email"
                ? "email"
                : c === "telefone"
                  ? "tel"
                  : "text"
          }
          autoComplete="off"
          inputMode={c === "documento" || c === "cep" ? "numeric" : undefined}
          aria-invalid={Boolean(erros[c])}
          aria-describedby={erros[c] ? `erro-${c}` : c === "documento" ? "ajuda-cpf" : undefined}
          onChange={(e) => {
            setForm({ ...form, [c]: e.target.value });
            setDuplicado(false);
            setConfirmarDuplicidade(false);
            setErros({ ...erros, [c]: "" });
          }}
          onBlur={() => {
            if (c === "documento" && form.documento && !cpfValido(form.documento.trim()))
              setErros((e) => ({ ...e, documento: "Confira os dígitos do CPF." }));
          }}
        />
        {c === "documento" && <small id="ajuda-cpf">Pode ser cadastrado sem CPF.</small>}
        {erros[c] && (
          <small className="erro-campo-paciente" id={`erro-${c}`}>
            {erros[c]}
          </small>
        )}
      </div>
    );
  }
  return (
    <>
      <div className="acoes-topo-pacientes">
        <p>
          {podeEditar
            ? "Cadastros administrativos da clínica"
            : "Pacientes com vínculo assistencial vigente"}
        </p>
        {podeEditar && (
          <Botao
            onClick={() => editar(true)}
            disabled={
              ocupado ||
              editandoComplementos ||
              editandoVinculos ||
              modo === "novo" ||
              modo === "editar"
            }
          >
            Novo paciente
          </Botao>
        )}
      </div>
      <div className="grade-pacientes">
        <section className="coluna-lista-pacientes" aria-labelledby="lista-titulo">
          <h2 id="lista-titulo">Localizar paciente</h2>
          <form className="busca-pacientes" onSubmit={buscar}>
            <label htmlFor="busca-paciente">Nome, nome social ou CPF completo</label>
            <input
              id="busca-paciente"
              value={termo}
              onChange={(e) => setTermo(e.target.value)}
              maxLength={100}
              autoComplete="off"
              type="search"
            />
            <div className="filtros-pacientes">
              <div>
                <label htmlFor="situacao-paciente">Situação</label>
                <select
                  id="situacao-paciente"
                  value={situacao}
                  onChange={(e) => setSituacao(e.target.value)}
                >
                  <option value="ativo">Ativos</option>
                  <option value="arquivado">Arquivados</option>
                  <option value="anonimizado">Anonimizados</option>
                  <option value="todos">Todos</option>
                </select>
              </div>
              <Botao type="submit" aparencia="secundario" disabled={buscando}>
                {buscando ? "Buscando…" : "Buscar"}
              </Botao>
            </div>
          </form>
          {erroLista && (
            <div className="erro-pacientes" role="alert" aria-label="Erro na busca">
              <p>{erroLista}</p>
              <Botao aparencia="discreto" onClick={() => buscar()} disabled={buscando}>
                Tentar novamente
              </Botao>
            </div>
          )}
          <p className="contagem-pacientes" role="status">
            {buscando
              ? "Atualizando a lista…"
              : `${lista.pacientes.length} ${lista.pacientes.length === 1 ? "cadastro exibido" : "cadastros exibidos"}`}
          </p>
          <ul className="lista-pacientes" aria-busy={buscando}>
            {lista.pacientes.map((p) => (
              <li key={p.id}>
                <button
                  className="item-paciente"
                  aria-pressed={paciente?.id === p.id}
                  onClick={() => abrir(p.id)}
                  disabled={
                    ocupado ||
                    editandoComplementos ||
                    editandoVinculos ||
                    modo === "novo" ||
                    modo === "editar"
                  }
                >
                  <strong>{p.nomeSocial || p.nome}</strong>
                  {p.nomeSocial && <span>{p.nome}</span>}
                  <span>Nascimento · {dataBr(p.nascimento)}</span>
                  <Selo
                    tom={ehAnonimizado(p) ? "aviso" : p.situacao === "ativo" ? "sucesso" : "neutro"}
                  >
                    {ehAnonimizado(p)
                      ? "Anonimizado"
                      : p.situacao === "ativo"
                        ? "Ativo"
                        : "Arquivado"}
                  </Selo>
                </button>
              </li>
            ))}
          </ul>
          {!lista.pacientes.length && !buscando && (
            <div className="vazio-pacientes">
              <h3>Nenhum paciente encontrado</h3>
              <p>
                Confira o nome e a situação selecionada.
                {podeEditar
                  ? " Para o primeiro cadastro, selecione Novo paciente."
                  : " Os pacientes aparecem aqui após a vinculação assistencial."}
              </p>
            </div>
          )}
          {lista.proximo && (
            <Botao
              aparencia="secundario"
              disabled={buscando}
              onClick={() => buscar(undefined, lista.proximo, aplicado)}
            >
              Carregar mais pacientes
            </Botao>
          )}
        </section>
        <section
          className="painel-paciente"
          aria-labelledby="detalhe-titulo"
          aria-busy={ocupado || abrindo}
        >
          <h2 id="detalhe-titulo" ref={titulo} tabIndex={-1}>
            {paciente ? paciente.nomeSocial || paciente.nome : "Dados do paciente"}
          </h2>
          {erro && modo === "detalhe" && (
            <p
              className="erro-pacientes"
              role="alert"
              aria-label="Erro no cadastro"
              ref={alerta}
              tabIndex={-1}
            >
              {erro}
            </p>
          )}
          {abrindo && <p role="status">Abrindo cadastro…</p>}
          {!paciente && !abrindo && modo !== "novo" && (
            <p className="orientacao-pacientes">
              Selecione um paciente na lista para conferir os dados de cadastro e contato.
            </p>
          )}
          {modo === "detalhe" && paciente && (
            <>
              <Selo
                tom={
                  ehAnonimizado(paciente)
                    ? "aviso"
                    : paciente.situacao === "ativo"
                      ? "sucesso"
                      : "neutro"
                }
              >
                {ehAnonimizado(paciente)
                  ? "Identificadores anonimizados"
                  : paciente.situacao === "ativo"
                    ? "Cadastro ativo"
                    : "Cadastro arquivado"}
              </Selo>
              {ehAnonimizado(paciente) && (
                <p className="orientacao-pacientes">
                  Identificadores administrativos substituídos de forma irreversível. O conteúdo
                  clínico permanece sob guarda e o cadastro não pode ser editado ou reativado.
                </p>
              )}
              <dl className="dados-paciente">
                <dt>Nome completo</dt>
                <dd>{paciente.nome}</dd>
                <dt>Nome social</dt>
                <dd>{paciente.nomeSocial || "Não informado"}</dd>
                <dt>Nascimento</dt>
                <dd>{dataBr(paciente.nascimento)}</dd>
                <dt>CPF</dt>
                <dd>{cpfBr(paciente.documento)}</dd>
                <dt>Telefone</dt>
                <dd>{telefoneBr(paciente.telefone)}</dd>
                <dt>E-mail</dt>
                <dd>
                  {paciente.email ? (
                    <>
                      {paciente.email.split("@")[0]}
                      <wbr />@{paciente.email.split("@")[1]}
                    </>
                  ) : (
                    "Não informado"
                  )}
                </dd>
                <dt>Endereço</dt>
                <dd>
                  {[
                    paciente.logradouro,
                    paciente.numero,
                    paciente.complemento,
                    paciente.bairro,
                    paciente.cidade,
                    paciente.uf,
                    paciente.cep,
                  ]
                    .filter(Boolean)
                    .join(" · ") || "Não informado"}
                </dd>
              </dl>
              {podeEditar && !ehAnonimizado(paciente) && (
                <div className="acoes-paciente">
                  <Botao
                    aparencia="secundario"
                    disabled={ocupado || editandoComplementos || editandoVinculos}
                    onClick={() => editar()}
                  >
                    Editar cadastro
                  </Botao>
                  <Botao
                    aparencia="discreto"
                    disabled={ocupado || editandoComplementos || editandoVinculos}
                    onClick={() => setDialogo(true)}
                  >
                    {paciente.situacao === "ativo" ? "Arquivar paciente" : "Reativar cadastro"}
                  </Botao>
                </div>
              )}
              <Vinculos
                key={`vinculos-${paciente.id}-${paciente.versao}`}
                pacienteId={paciente.id}
                podeEditar={podeEditar && !ehAnonimizado(paciente) && !editandoComplementos}
                aoEditar={setEditandoVinculos}
                aoAtualizar={async () => {
                  await abrir(paciente.id);
                  notificar("Vínculos e decisões atualizados.");
                }}
              />
              <Complementos
                key={`apoio-${paciente.id}-${paciente.versao}`}
                pacienteId={paciente.id}
                podeEditar={podeEditar && !ehAnonimizado(paciente) && !editandoVinculos}
                podeAutorizarExcecao={podeAutorizarExcecao}
                aoEditar={setEditandoComplementos}
                aoAtualizar={async () => {
                  await abrir(paciente.id);
                  notificar("Dados de apoio atualizados.");
                }}
              />
              <ArquivosHistorico
                key={`arquivos-${paciente.id}-${paciente.versao}`}
                pacienteId={paciente.id}
              />
            </>
          )}
        </section>
        <Painel
          aberto={modo === "novo" || modo === "editar"}
          titulo={modo === "novo" ? "Novo paciente" : "Editar cadastro"}
          descricao="Nome completo e data de nascimento são obrigatórios. Contato e endereço podem ser preenchidos depois."
          aoFechar={() => {
            if (ocupado) return;
            setModo(paciente ? "detalhe" : null);
            setErro("");
          }}
          largura="largo"
        >
          {erro && (modo === "novo" || modo === "editar") && (
            <p
              className="erro-pacientes"
              role="alert"
              aria-label="Erro no cadastro"
              ref={alerta}
              tabIndex={-1}
            >
              {erro}
            </p>
          )}
          <form onSubmit={salvar} noValidate>
            <fieldset disabled={ocupado}>
              <legend>Identificação</legend>
              <div className="campos-pacientes">
                {(["nome", "nomeSocial", "nascimento", "documento"] as Campo[]).map(campo)}
              </div>
            </fieldset>
            <fieldset disabled={ocupado}>
              <legend>Contato</legend>
              <div className="campos-pacientes">
                {(["telefone", "email"] as Campo[]).map(campo)}
              </div>
            </fieldset>
            {menorNovo && (
              <fieldset className="representacao-inicial" disabled={ocupado}>
                <legend>Representação de menor</legend>
                <p className="orientacao-pacientes">
                  Registre responsável vigente. Se estiver indisponível, solicite avaliação da
                  administração.
                </p>
                {podeAutorizarExcecao && (
                  <label className="confirmar-duplicidade">
                    <input
                      type="checkbox"
                      checked={usarExcecao}
                      onChange={(e) => setUsarExcecao(e.target.checked)}
                    />
                    Responsável indisponível: registrar exceção justificada
                  </label>
                )}
                {usarExcecao && podeAutorizarExcecao ? (
                  <CamposExcecao
                    dados={excecaoInicial}
                    alterar={setExcecaoInicial}
                    prefixo="inicial-excecao"
                  />
                ) : (
                  <CamposResponsavel
                    dados={responsavelInicial}
                    alterar={setResponsavelInicial}
                    prefixo="inicial-responsavel"
                    erros={Object.fromEntries(
                      Object.entries(erros)
                        .filter(([k]) => k.startsWith("responsavelInicial."))
                        .map(([k, v]) => [k.slice("responsavelInicial.".length), v]),
                    )}
                  />
                )}
              </fieldset>
            )}
            <fieldset disabled={ocupado}>
              <legend>Endereço</legend>
              <div className="campos-pacientes">
                {(
                  [
                    "logradouro",
                    "numero",
                    "complemento",
                    "bairro",
                    "cidade",
                    "uf",
                    "cep",
                  ] as Campo[]
                ).map(campo)}
              </div>
            </fieldset>
            {duplicado && (
              <label className="confirmar-duplicidade">
                <input
                  type="checkbox"
                  checked={confirmarDuplicidade}
                  onChange={(e) => setConfirmarDuplicidade(e.target.checked)}
                />
                Revisei os cadastros e confirmo que se trata de outra pessoa.
              </label>
            )}
            <div className="acoes-paciente">
              <Botao type="submit" disabled={ocupado || (duplicado && !confirmarDuplicidade)}>
                {ocupado ? "Salvando…" : "Salvar cadastro"}
              </Botao>
              <Botao
                aparencia="discreto"
                disabled={ocupado}
                onClick={() => {
                  setModo(paciente ? "detalhe" : null);
                  setErro("");
                }}
              >
                Cancelar edição
              </Botao>
            </div>
          </form>
        </Painel>
      </div>
      <Dialogo
        aberto={dialogo}
        titulo={paciente?.situacao === "ativo" ? "Arquivar paciente?" : "Reativar cadastro?"}
        descricao={
          paciente?.situacao === "ativo"
            ? "O paciente deixará a lista de ativos. Seus vínculos e histórico serão preservados."
            : "O paciente voltará à lista de ativos."
        }
        aoFechar={() => {
          if (!ocupado) setDialogo(false);
        }}
      >
        <div className="acoes-paciente">
          <Botao aparencia="secundario" disabled={ocupado} onClick={() => setDialogo(false)}>
            Voltar
          </Botao>
          <Botao disabled={ocupado} onClick={arquivar}>
            {ocupado ? "Atualizando…" : "Confirmar"}
          </Botao>
        </div>
      </Dialogo>
    </>
  );
}
