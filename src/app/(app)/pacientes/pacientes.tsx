"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent } from "react";
import type { ListaPacientes, PacienteDetalhe } from "@/modules/pacientes/application/pacientes";
import { criarPacienteSchema, cpfValido, ehAnonimizado } from "@/modules/pacientes/domain/paciente";
import { AbasNavegacao, Botao, Dialogo, Painel, Selo } from "@/shared/ui/componentes";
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
type AbaPaciente = "resumo" | "atendimentos" | "arquivos" | "prontuario" | "financeiro";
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
function iniciais(nome: string) {
  const partes = nome.trim().split(/\s+/).filter(Boolean);
  return [partes[0]?.[0], partes.length > 1 ? partes.at(-1)?.[0] : undefined]
    .filter(Boolean)
    .join("")
    .toLocaleUpperCase("pt-BR");
}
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
  pacienteInicial,
  podeAgendar = false,
  podeAtendimentos = false,
  podeArquivos = false,
  podeProntuario = false,
  podeFinanceiro = false,
  aba = "resumo",
}: {
  inicial: ListaPacientes;
  podeEditar: boolean;
  podeAutorizarExcecao?: boolean;
  abrirNovo?: boolean;
  pacienteInicial?: PacienteDetalhe;
  podeAgendar?: boolean;
  podeAtendimentos?: boolean;
  podeArquivos?: boolean;
  podeProntuario?: boolean;
  podeFinanceiro?: boolean;
  aba?: AbaPaciente;
}) {
  const router = useRouter();
  const somenteDetalhe = Boolean(pacienteInicial);
  const abas = pacienteInicial
    ? [
        { titulo: "Resumo", href: `/pacientes/${pacienteInicial.id}?aba=resumo` },
        ...(podeAtendimentos
          ? [{ titulo: "Atendimentos", href: `/pacientes/${pacienteInicial.id}?aba=atendimentos` }]
          : []),
        ...(podeArquivos
          ? [{ titulo: "Arquivos", href: `/pacientes/${pacienteInicial.id}?aba=arquivos` }]
          : []),
        ...(podeProntuario
          ? [{ titulo: "Prontuário", href: `/pacientes/${pacienteInicial.id}?aba=prontuario` }]
          : []),
        ...(podeFinanceiro
          ? [{ titulo: "Financeiro", href: `/pacientes/${pacienteInicial.id}?aba=financeiro` }]
          : []),
      ]
    : [];
  const [lista, setLista] = useState(inicial),
    [termo, setTermo] = useState(""),
    [situacao, setSituacao] = useState("ativo");
  const [aplicado, setAplicado] = useState({ termo: "", situacao: "ativo" });
  const [paciente, setPaciente] = useState<PacienteDetalhe | null>(pacienteInicial ?? null),
    [modo, setModo] = useState<"novo" | "editar" | "detalhe" | null>(() =>
      somenteDetalhe ? "detalhe" : abrirNovo && podeEditar ? "novo" : null,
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
  const detalheAberto = Boolean(paciente) || abrindo;
  const primeiraBusca = useRef(true);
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
  useEffect(() => {
    if (somenteDetalhe) return;
    // A busca acompanha a digitação; a primeira renderização já traz a lista inicial.
    if (primeiraBusca.current) {
      primeiraBusca.current = false;
      return;
    }
    const espera = setTimeout(() => void buscar(undefined, null, { termo, situacao }), 300);
    return () => clearTimeout(espera);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [termo, situacao, somenteDetalhe]);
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
  function fecharFormulario() {
    if (ocupado) return;
    setModo(paciente ? "detalhe" : null);
    setErro("");
    if (abrirNovo && !somenteDetalhe) router.replace("/pacientes");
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
      if (modo === "novo") router.push(`/pacientes/${r.paciente.id}`);
      else requestAnimationFrame(() => titulo.current?.focus());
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
                : c === "numero"
                  ? 20
                  : c === "complemento" || c === "bairro" || c === "cidade"
                    ? 80
                    : c === "email"
                      ? 254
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
      {!somenteDetalhe && (
        <header className="topo-pacientes">
          <div>
            <h1>Pacientes</h1>
            {!podeEditar && (
              <p className="subtitulo-pacientes">Pacientes com vínculo assistencial vigente</p>
            )}
          </div>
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
        </header>
      )}
      <div className="grade-lista-pacientes">
        {!somenteDetalhe && (
          <section className="coluna-lista-pacientes" aria-labelledby="lista-titulo">
            <h2 id="lista-titulo" className="visualmente-oculto">
              Lista de pacientes
            </h2>
            <form className="busca-pacientes" onSubmit={buscar} role="search">
              <div className="campo-busca-pacientes">
                <label htmlFor="busca-paciente" className="visualmente-oculto">
                  Buscar por nome, nome social ou CPF completo
                </label>
                <input
                  id="busca-paciente"
                  value={termo}
                  onChange={(e) => setTermo(e.target.value)}
                  maxLength={100}
                  autoComplete="off"
                  type="search"
                  placeholder="Buscar por nome ou CPF"
                />
              </div>
              <div className="filtro-situacao-pacientes">
                <label htmlFor="situacao-paciente" className="visualmente-oculto">
                  Situação do cadastro
                </label>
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
            </form>
            {erroLista && (
              <div className="erro-pacientes" role="alert" aria-label="Erro na busca">
                <p>{erroLista}</p>
                <Botao aparencia="discreto" onClick={() => buscar()} disabled={buscando}>
                  Tentar novamente
                </Botao>
              </div>
            )}
            <p
              className="contagem-pacientes"
              role="status"
              hidden={!lista.pacientes.length && !buscando}
            >
              {buscando
                ? "Atualizando a lista…"
                : `${lista.pacientes.length} ${lista.pacientes.length === 1 ? "cadastro exibido" : "cadastros exibidos"}`}
            </p>
            <ul className="lista-pacientes" aria-busy={buscando}>
              {lista.pacientes.map((p) => (
                <li key={p.id}>
                  <Link className="item-paciente" href={`/pacientes/${p.id}`} prefetch={false}>
                    <span className="item-paciente-nome">
                      <strong>{p.nomeSocial || p.nome}</strong>
                      {p.nomeSocial && <span>{p.nome}</span>}
                    </span>
                    <span className="item-paciente-nascimento">
                      <span className="visualmente-oculto">Nascimento </span>
                      {dataBr(p.nascimento)}
                    </span>
                    <Selo
                      tom={
                        ehAnonimizado(p) ? "aviso" : p.situacao === "ativo" ? "sucesso" : "neutro"
                      }
                    >
                      {ehAnonimizado(p)
                        ? "Anonimizado"
                        : p.situacao === "ativo"
                          ? "Ativo"
                          : "Arquivado"}
                    </Selo>
                  </Link>
                </li>
              ))}
            </ul>
            {!lista.pacientes.length && !buscando && (
              <div className="vazio-pacientes">
                {aplicado.termo.trim() ? (
                  <>
                    <h3>Nenhum resultado para “{aplicado.termo.trim()}”</h3>
                    <p>Confira a grafia ou busque pelo CPF completo.</p>
                    <Botao aparencia="secundario" onClick={() => setTermo("")}>
                      Limpar busca
                    </Botao>
                  </>
                ) : podeEditar ? (
                  <>
                    <h3>
                      {aplicado.situacao === "ativo"
                        ? "Nenhum paciente cadastrado"
                        : "Nenhum cadastro nesta situação"}
                    </h3>
                    <p>
                      {aplicado.situacao === "ativo"
                        ? "Cadastre o primeiro paciente para começar a agendar sessões."
                        : "Escolha outra situação para ver os demais cadastros."}
                    </p>
                    {aplicado.situacao === "ativo" && (
                      <Botao onClick={() => editar(true)}>Cadastrar primeiro paciente</Botao>
                    )}
                  </>
                ) : (
                  <>
                    <h3>Nenhum paciente por aqui</h3>
                    <p>Os pacientes aparecem aqui após a vinculação assistencial.</p>
                  </>
                )}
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
        )}
        {somenteDetalhe && detalheAberto && (
          <section
            className="painel-paciente"
            aria-labelledby="detalhe-titulo"
            aria-busy={ocupado || abrindo}
          >
            {paciente ? (
              <header className="cabecalho-detalhe-paciente">
                <div className="identidade-paciente">
                  <span className="iniciais-paciente" aria-hidden="true">
                    {ehAnonimizado(paciente) ? "•" : iniciais(paciente.nomeSocial || paciente.nome)}
                  </span>
                  <div className="identidade-paciente-texto">
                    <p className="rotulo-paciente">Cadastro do paciente</p>
                    <h1 id="detalhe-titulo" ref={titulo} tabIndex={-1}>
                      {paciente.nomeSocial || paciente.nome}
                    </h1>
                    {paciente.nomeSocial && (
                      <p className="nome-registro-paciente">Nome de registro: {paciente.nome}</p>
                    )}
                    <p className="identificacao-paciente">
                      Nascimento: {dataBr(paciente.nascimento)}
                    </p>
                    <div className="situacao-cabecalho-paciente">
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
                    </div>
                  </div>
                </div>
                <div className="apoio-cabecalho-paciente">
                  <div className="contato-cabecalho-paciente">
                    <span>Contato</span>
                    <strong>{telefoneBr(paciente.telefone)}</strong>
                    <span>{paciente.email || "E-mail não informado"}</span>
                  </div>
                  <div className="acoes-cabecalho-paciente">
                    {podeEditar && !ehAnonimizado(paciente) && (
                      <Botao
                        aparencia="secundario"
                        disabled={ocupado || editandoComplementos || editandoVinculos}
                        onClick={() => editar()}
                      >
                        Editar cadastro
                      </Botao>
                    )}
                    {podeAgendar && paciente.situacao === "ativo" && !ehAnonimizado(paciente) && (
                      <Link
                        className="ui-botao ui-botao--primario"
                        href="/agenda/nova"
                        prefetch={false}
                      >
                        Agendar sessão
                      </Link>
                    )}
                  </div>
                </div>
              </header>
            ) : (
              <h1 id="detalhe-titulo" ref={titulo} tabIndex={-1}>
                Dados do paciente
              </h1>
            )}
            {paciente && (
              <AbasNavegacao
                rotulo="Seções do paciente"
                itens={abas}
                atual={`/pacientes/${paciente.id}?aba=${aba}`}
                className="abas-paciente"
              />
            )}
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
            {modo === "detalhe" && paciente && (
              <div
                role="region"
                aria-label={
                  {
                    resumo: "Resumo do paciente",
                    atendimentos: "Atendimentos do paciente",
                    arquivos: "Arquivos do paciente",
                    prontuario: "Prontuário do paciente",
                    financeiro: "Financeiro do paciente",
                  }[aba]
                }
              >
                {aba === "resumo" && ehAnonimizado(paciente) && (
                  <p className="orientacao-pacientes">
                    Identificadores administrativos substituídos de forma irreversível. O conteúdo
                    clínico permanece sob guarda e o cadastro não pode ser editado ou reativado.
                  </p>
                )}
                {aba === "resumo" && (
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
                )}
                {aba === "resumo" && podeEditar && !ehAnonimizado(paciente) && (
                  <div className="acoes-paciente">
                    <Botao
                      aparencia="discreto"
                      disabled={ocupado || editandoComplementos || editandoVinculos}
                      onClick={() => setDialogo(true)}
                    >
                      {paciente.situacao === "ativo" ? "Arquivar paciente" : "Reativar cadastro"}
                    </Botao>
                  </div>
                )}
                {aba === "resumo" && (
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
                )}
                {aba === "resumo" && (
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
                )}
                {aba === "atendimentos" && (
                  <ArquivosHistorico
                    key={`historico-${paciente.id}`}
                    pacienteId={paciente.id}
                    modo="historico"
                  />
                )}
                {aba === "arquivos" && (
                  <ArquivosHistorico
                    key={`arquivos-${paciente.id}`}
                    pacienteId={paciente.id}
                    modo="anexos"
                  />
                )}
                {aba === "prontuario" && (
                  <section className="apoio-paciente" aria-label="Prontuário do paciente">
                    <h2>Prontuário</h2>
                    <p>
                      Consulte os registros clínicos da sua especialidade no módulo de prontuários.
                      O acesso é verificado novamente ao abrir cada registro.
                    </p>
                    <Link
                      className="ui-botao ui-botao--secundario"
                      href="/prontuario"
                      prefetch={false}
                    >
                      Abrir prontuários
                    </Link>
                  </section>
                )}
                {aba === "financeiro" && (
                  <>
                    <section className="apoio-paciente" aria-label="Cobranças">
                      <h2>Cobranças</h2>
                      <p>Consulte cobranças, pagamentos e recibos no módulo financeiro.</p>
                      <Link
                        className="ui-botao ui-botao--secundario"
                        href="/financeiro/cobrancas"
                        prefetch={false}
                      >
                        Abrir cobranças
                      </Link>
                    </section>
                    <ArquivosHistorico
                      key={`financeiro-${paciente.id}`}
                      pacienteId={paciente.id}
                      modo="financeiro"
                    />
                  </>
                )}
              </div>
            )}
          </section>
        )}
        <Painel
          aberto={modo === "novo" || modo === "editar"}
          titulo={modo === "novo" ? "Novo paciente" : "Editar cadastro"}
          descricao="Nome completo e data de nascimento são obrigatórios. Contato e endereço podem ser preenchidos depois."
          aoFechar={fecharFormulario}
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
              <Botao aparencia="discreto" disabled={ocupado} onClick={fecharFormulario}>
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
