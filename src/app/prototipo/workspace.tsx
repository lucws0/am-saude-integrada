"use client";

import { useRef, useState, type FormEvent } from "react";
import { Botao, Dialogo, EstadoTela, Selo } from "@/shared/ui/componentes";
import {
  dias,
  navegacao,
  perfis,
  profissionais,
  sessoes,
  titulos,
  type PerfilDemo,
  type SessaoDemo,
  type TelaDemo,
} from "./dados";
import "./workspace.css";

type Estado = "pronto" | "carregando" | "vazio" | "erro" | "negado";
const rotulosEstado: Record<Estado, string> = {
  pronto: "Conteúdo",
  carregando: "Carregamento",
  vazio: "Sem resultados",
  erro: "Erro",
  negado: "Acesso negado",
};
const moeda = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });

export function Prototipo() {
  const [perfil, setPerfil] = useState<PerfilDemo>("recepcao");
  return (
    <div className="prototipo">
      <div className="demo-barra">
        <p>
          <strong>Protótipo de interface</strong>
          <span>Dados fictícios · nada é gravado</span>
        </p>
        <label>
          Perfil de demonstração
          <select value={perfil} onChange={(e) => setPerfil(e.target.value as PerfilDemo)}>
            {Object.entries(perfis).map(([valor, nome]) => (
              <option key={valor} value={valor}>
                {nome}
              </option>
            ))}
          </select>
        </label>
      </div>
      <EspacoClinica key={perfil} perfil={perfil} />
    </div>
  );
}

function EspacoClinica({ perfil }: { perfil: PerfilDemo }) {
  const [tela, setTela] = useState<TelaDemo>("agenda");
  const [estado, setEstado] = useState<Estado>("pronto");
  const [menu, setMenu] = useState(false);
  const [dia, setDia] = useState(3);
  const [vista, setVista] = useState<"dia" | "semana">("dia");
  const [profissional, setProfissional] = useState("");
  const [sala, setSala] = useState("");
  const [busca, setBusca] = useState("");
  const [mensagem, setMensagem] = useState("");
  const [nova, setNova] = useState(false);
  const [erroForm, setErroForm] = useState("");
  const [camposInvalidos, setCamposInvalidos] = useState<string[]>([]);
  const [cancelar, setCancelar] = useState<SessaoDemo | null>(null);
  const [canceladas, setCanceladas] = useState<string[]>([]);
  const [detalhe, setDetalhe] = useState<string | null>(null);
  const tituloRef = useRef<HTMLHeadingElement>(null);
  const clinico = perfil === "psicologo" || perfil === "fisioterapeuta";
  const podeAgendar = perfil !== "financeiro";
  const nomeProprio = perfil === "psicologo" ? profissionais[0] : profissionais[1];
  const escopo = sessoes.filter((s) => !clinico || s.profissional === nomeProprio);
  const filtradas = escopo.filter(
    (s) => (!profissional || s.profissional === profissional) && (!sala || s.sala === sala),
  );
  const doDia = filtradas.filter((s) => s.dia === dia);
  const pacientes = [...new Map(escopo.map((s) => [s.paciente, s])).values()].filter((s) =>
    s.paciente.toLocaleLowerCase("pt-BR").includes(busca.toLocaleLowerCase("pt-BR")),
  );

  function mudarTela(destino: TelaDemo) {
    setTela(destino);
    setEstado("pronto");
    setMensagem("");
    setMenu(false);
    requestAnimationFrame(() => tituloRef.current?.focus());
  }
  function recuperar() {
    if (estado === "negado") setTela("agenda");
    setProfissional("");
    setSala("");
    setBusca("");
    setEstado("pronto");
  }
  function confirmarPrevia(evento: FormEvent<HTMLFormElement>) {
    evento.preventDefault();
    const dados = new FormData(evento.currentTarget);
    const faltantes = ["paciente", "data", "horario"].filter((campo) => !dados.get(campo));
    setCamposInvalidos(faltantes);
    if (faltantes.length) {
      setErroForm("Informe paciente, data e horário para visualizar a prévia.");
      const campo = evento.currentTarget.elements.namedItem(faltantes[0]);
      if (campo instanceof HTMLElement) campo.focus();
      return;
    }
    setNova(false);
    setErroForm("");
    setMensagem("Prévia confirmada. Nenhuma sessão foi gravada.");
  }
  function renderSessao(sessao: SessaoDemo) {
    const cancelada = canceladas.includes(sessao.id);
    return (
      <article className={`agenda-sessao ${cancelada ? "sessao-cancelada" : ""}`} key={sessao.id}>
        <div className="sessao-horario">
          <strong>{sessao.inicio}</strong>
          <span>{sessao.fim}</span>
        </div>
        <div className="sessao-conteudo">
          <div className="sessao-principal">
            <h3>{sessao.paciente}</h3>
            <Selo tom={cancelada ? "neutro" : sessao.status === "Confirmado" ? "sucesso" : "aviso"}>
              {cancelada ? "Cancelado" : sessao.status}
            </Selo>
          </div>
          <p>
            {sessao.servico} <span aria-hidden="true">·</span> {sessao.profissional}
          </p>
          <div className="sessao-metadados">
            <span>{sessao.sala}</span>
            {sessao.recorrente && <span>↻ Semanal</span>}
          </div>
        </div>
        {podeAgendar && (
          <Botao
            aparencia="discreto"
            disabled={cancelada}
            aria-label={`Cancelar sessão de ${sessao.paciente}`}
            onClick={() => setCancelar(sessao)}
          >
            Cancelar
          </Botao>
        )}
      </article>
    );
  }

  return (
    <div className="clinica-layout">
      <aside className="clinica-lateral">
        <div className="lateral-marca">
          <span className="marca" aria-hidden="true">
            AM
          </span>
          <div>
            <strong>AM Saúde Integrada</strong>
            <span>Psicologia e fisioterapia</span>
          </div>
        </div>
        <button
          type="button"
          className="menu-mobile"
          aria-expanded={menu}
          aria-controls="navegacao-clinica"
          onClick={() => setMenu(!menu)}
        >
          {menu ? "Fechar menu" : "Abrir menu"} <span aria-hidden="true">☰</span>
        </button>
        <nav
          id="navegacao-clinica"
          className={menu ? "navegacao aberta" : "navegacao"}
          aria-label="Módulos da clínica"
        >
          <p className="nav-legenda">Rotina da clínica</p>
          {navegacao[perfil].map((item, indice) => (
            <button
              key={item}
              type="button"
              aria-current={tela === item ? "page" : undefined}
              onClick={() => mudarTela(item)}
            >
              <span className="nav-numero" aria-hidden="true">
                {String(indice + 1).padStart(2, "0")}
              </span>
              {item === "financeiro" && clinico ? "Minha produção" : titulos[item]}
            </button>
          ))}
        </nav>
        <div className="lateral-contexto">
          <span className="avatar" aria-hidden="true">
            {clinico
              ? nomeProprio
                  .split(" ")
                  .map((n) => n[0])
                  .join("")
              : "AM"}
          </span>
          <div>
            <strong>{clinico ? nomeProprio : "Equipe da clínica"}</strong>
            <span>{perfis[perfil]}</span>
          </div>
        </div>
      </aside>
      <div className="clinica-area">
        <header className="area-topo">
          <p>
            Clínica <span aria-hidden="true">/</span> {titulos[tela]}
          </p>
          <span className="area-escopo">
            {clinico
              ? "Meus atendimentos"
              : perfil === "financeiro"
                ? "Informações para cobrança"
                : "Visão da equipe"}
          </span>
        </header>
        <main className="clinica-conteudo">
          <div className="titulo-pagina">
            <div>
              <p className="sobre-titulo">
                {tela === "agenda" ? "Cuidado, encontro por encontro" : "Rotina organizada"}
              </p>
              <h1 ref={tituloRef} id="conteudo" tabIndex={-1}>
                {tela === "financeiro" && clinico ? "Minha produção" : titulos[tela]}
              </h1>
              <p>
                {tela === "agenda"
                  ? "Organize os atendimentos e acompanhe o dia da clínica."
                  : "Uma prévia de como estas informações serão organizadas."}
              </p>
            </div>
            {tela === "agenda" && podeAgendar && estado === "pronto" && (
              <Botao
                onClick={() => {
                  setErroForm("");
                  setCamposInvalidos([]);
                  setNova(true);
                }}
              >
                <span aria-hidden="true">＋</span> Nova sessão
              </Botao>
            )}
          </div>
          <div className="demo-estados">
            <label>
              Estado de demonstração
              <select
                value={estado}
                onChange={(e) => {
                  setEstado(e.target.value as Estado);
                  setMensagem("");
                }}
              >
                {Object.entries(rotulosEstado).map(([valor, nome]) => (
                  <option key={valor} value={valor}>
                    {nome}
                  </option>
                ))}
              </select>
            </label>
            <p>Explore os estados e a navegação de cada perfil.</p>
          </div>
          <div className="mensagem-area" role="status" aria-live="polite">
            {mensagem && <p className="mensagem-sucesso">✓ {mensagem}</p>}
          </div>
          {estado !== "pronto" ? (
            <EstadoTela tipo={estado} aoRecuperar={recuperar} />
          ) : tela === "agenda" ? (
            <>
              <div className="agenda-filtros">
                <div className="grupo-filtros">
                  <label>
                    Profissional
                    <select value={profissional} onChange={(e) => setProfissional(e.target.value)}>
                      <option value="">{clinico ? nomeProprio : "Todos os profissionais"}</option>
                      {!clinico && profissionais.map((p) => <option key={p}>{p}</option>)}
                    </select>
                  </label>
                  <label>
                    Local
                    <select value={sala} onChange={(e) => setSala(e.target.value)}>
                      <option value="">Todos os locais</option>
                      {["Sala 01", "Sala 02", "Online"].map((s) => (
                        <option key={s}>{s}</option>
                      ))}
                    </select>
                  </label>
                </div>
                <div className="alternador" role="group" aria-label="Visualização da agenda">
                  <button
                    type="button"
                    aria-pressed={vista === "dia"}
                    onClick={() => setVista("dia")}
                  >
                    Dia
                  </button>
                  <button
                    type="button"
                    aria-pressed={vista === "semana"}
                    onClick={() => setVista("semana")}
                  >
                    Semana
                  </button>
                </div>
              </div>
              <div className={`agenda-layout ${vista === "semana" ? "visualizacao-semana" : ""}`}>
                <section className="agenda-painel" aria-labelledby="periodo-agenda">
                  <div className="agenda-periodo">
                    <h2 id="periodo-agenda">
                      Novembro <span>2026</span>
                    </h2>
                    <span>Semana de 2 a 6</span>
                  </div>
                  <div className="faixa-dias" role="group" aria-label="Dia da agenda">
                    {dias.map((d) => (
                      <button
                        type="button"
                        key={d.numero}
                        aria-pressed={dia === d.numero}
                        aria-label={`${d.longo}, ${d.numero} de novembro`}
                        onClick={() => {
                          setDia(d.numero);
                          setVista("dia");
                        }}
                      >
                        <span>{d.nome}</span>
                        <strong>{d.numero}</strong>
                        <span className="ponto-dia" aria-hidden="true">
                          {filtradas.some((s) => s.dia === d.numero) ? "•" : "·"}
                        </span>
                      </button>
                    ))}
                  </div>
                  {vista === "dia" ? (
                    <>
                      <div className="agenda-lista-topo">
                        <h2>
                          {dias.find((d) => d.numero === dia)?.longo}, {dia} de novembro
                        </h2>
                        <span>{doDia.length} atendimentos</span>
                      </div>
                      <div className="agenda-lista">
                        {doDia.length ? (
                          doDia.map(renderSessao)
                        ) : (
                          <EstadoTela
                            tipo="vazio"
                            aoRecuperar={() => {
                              setDia(3);
                              setProfissional("");
                              setSala("");
                            }}
                          />
                        )}
                      </div>
                    </>
                  ) : (
                    <div className="semana-grade">
                      {dias.map((d) => (
                        <section className="semana-dia" key={d.numero}>
                          <h3>
                            {d.nome}, {d.numero}/11
                          </h3>
                          {filtradas.filter((s) => s.dia === d.numero).length ? (
                            filtradas
                              .filter((s) => s.dia === d.numero)
                              .map((s) => (
                                <button
                                  type="button"
                                  key={s.id}
                                  className="semana-sessao"
                                  onClick={() => {
                                    setDia(d.numero);
                                    setVista("dia");
                                  }}
                                >
                                  <strong>{s.inicio}</strong>
                                  <span>{s.paciente}</span>
                                  <small>
                                    {s.servico} · {s.sala}
                                  </small>
                                  {canceladas.includes(s.id) && <Selo>Cancelado</Selo>}
                                </button>
                              ))
                          ) : (
                            <p className="semana-vazia">Sem atendimentos</p>
                          )}
                        </section>
                      ))}
                    </div>
                  )}
                </section>
                <aside className="agenda-resumo" aria-label="Acompanhamento da agenda">
                  <section className="resumo-painel">
                    <p className="sobre-titulo">Seu dia em números</p>
                    <h2>{dia} de novembro</h2>
                    <dl className="resumo-numeros">
                      <div>
                        <dt>Atendimentos</dt>
                        <dd>{doDia.length}</dd>
                      </div>
                      <div>
                        <dt>Confirmados</dt>
                        <dd>
                          {
                            doDia.filter(
                              (s) => s.status === "Confirmado" && !canceladas.includes(s.id),
                            ).length
                          }
                        </dd>
                      </div>
                      <div>
                        <dt>Online</dt>
                        <dd>{doDia.filter((s) => s.sala === "Online").length}</dd>
                      </div>
                    </dl>
                  </section>
                  <section className="resumo-espera">
                    <span className="resumo-sinal" aria-hidden="true">
                      ↗
                    </span>
                    <h2>Um horário pode fazer a diferença.</h2>
                    <p>Consulte as preferências antes de oferecer uma vaga da agenda.</p>
                    <Botao aparencia="secundario" onClick={() => setDetalhe("Lista de espera")}>
                      Ver lista de espera
                    </Botao>
                  </section>
                  <p className="agenda-nota">
                    Horários no fuso da clínica.
                    <br />
                    America/Maceio
                  </p>
                </aside>
              </div>
            </>
          ) : tela === "pacientes" ? (
            <section className="painel-conteudo">
              <div className="painel-cabecalho">
                <h2>
                  {clinico
                    ? "Pacientes vinculados"
                    : perfil === "financeiro"
                      ? "Identificação para cobrança"
                      : "Pessoas em acompanhamento"}
                </h2>
                <label>
                  Buscar paciente
                  <input
                    type="search"
                    value={busca}
                    onChange={(e) => setBusca(e.target.value)}
                    placeholder="Digite o nome"
                  />
                </label>
              </div>
              <div className="pacientes-lista">
                {pacientes.length ? (
                  pacientes.map((s) => (
                    <article key={s.paciente}>
                      <span className="avatar" aria-hidden="true">
                        {s.paciente
                          .split(" ")
                          .map((n) => n[0])
                          .join("")}
                      </span>
                      <div>
                        <h3>{s.paciente}</h3>
                        <p>
                          {perfil === "financeiro"
                            ? "Cadastro para cobrança"
                            : `${s.profissional} · vínculo ativo`}
                        </p>
                      </div>
                      <Botao
                        aparencia="secundario"
                        onClick={() => setDetalhe(`Ficha de ${s.paciente}`)}
                      >
                        Ver ficha
                      </Botao>
                    </article>
                  ))
                ) : (
                  <EstadoTela tipo="vazio" aoRecuperar={() => setBusca("")} />
                )}
              </div>
            </section>
          ) : tela === "prontuario" ? (
            <section className="painel-conteudo">
              <div className="painel-cabecalho">
                <div>
                  <p className="sobre-titulo">
                    {perfil === "psicologo" ? "Psicologia" : "Fisioterapia"}
                  </p>
                  <h2>Registros do meu atendimento</h2>
                </div>
                <Selo tom="informacao">Acesso clínico restrito</Selo>
              </div>
              <div className="registro-previa">
                <span>3 de novembro de 2026 · exemplo</span>
                <h3>{escopo[0]?.paciente}</h3>
                <p>
                  {perfil === "psicologo"
                    ? "Registro de sessão e documentos, separados das anotações privadas do autor."
                    : "Avaliação inicial, plano de tratamento e evolução organizados por sessão."}
                </p>
                <div className="status-galeria">
                  <Selo>Rascunho</Selo>
                  <Selo tom="sucesso">Finalizado</Selo>
                  <Selo tom="informacao">Adendo</Selo>
                </div>
                <Botao
                  aparencia="secundario"
                  onClick={() =>
                    setDetalhe(
                      perfil === "psicologo"
                        ? "Nota privada · somente autor"
                        : "Evolução fisioterapêutica",
                    )
                  }
                >
                  Visualizar organização do registro
                </Botao>
              </div>
            </section>
          ) : tela === "financeiro" ? (
            <section className="painel-conteudo">
              <div className="painel-cabecalho">
                <div>
                  <p className="sobre-titulo">Novembro de 2026 · valores ilustrativos</p>
                  <h2>
                    {clinico
                      ? "Recebimentos e meu repasse"
                      : perfil === "recepcao"
                        ? "Recebimentos de pacientes"
                        : "Contas a receber"}
                  </h2>
                </div>
                <Selo tom="neutro">BRL</Selo>
              </div>
              <div className="financeiro-resumo">
                <div>
                  <span>Recebido no período</span>
                  <strong>{moeda.format(18000 / 100)}</strong>
                </div>
                <div>
                  <span>{clinico ? "Meu repasse previsto" : "Em aberto"}</span>
                  <strong>{moeda.format((clinico ? 10800 : 16000) / 100)}</strong>
                </div>
              </div>
              <p className="tabela-ajuda" id="tabela-ajuda">
                Deslize a tabela para ver valores e situação.
              </p>
              <div
                className="tabela-regiao"
                role="region"
                aria-label="Cobranças ilustrativas"
                aria-describedby="tabela-ajuda"
                tabIndex={0}
              >
                <table>
                  <caption>
                    {clinico
                      ? "Minha produção · valores de exemplo"
                      : "Recebimentos · valores de exemplo"}
                  </caption>
                  <thead>
                    <tr>
                      <th scope="col">Paciente</th>
                      <th scope="col">Vencimento</th>
                      <th scope="col">Valor</th>
                      <th scope="col">Situação</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr>
                      <td>{escopo[0]?.paciente}</td>
                      <td>03/11/2026</td>
                      <td>{moeda.format(180)}</td>
                      <td>
                        <Selo tom="sucesso">Pago</Selo>
                      </td>
                    </tr>
                    <tr>
                      <td>{escopo[1]?.paciente}</td>
                      <td>05/11/2026</td>
                      <td>{moeda.format(160)}</td>
                      <td>
                        <Selo tom="aviso">Em aberto</Selo>
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
              <p className="nota-painel">
                {clinico
                  ? "Apenas produção e repasse do profissional selecionado."
                  : perfil === "recepcao"
                    ? "Contas a pagar e repasses não estão disponíveis neste perfil."
                    : "Recibos, pagamentos e repasses seguirão o escopo autorizado."}
              </p>
            </section>
          ) : tela === "indicadores" ? (
            <section className="painel-conteudo">
              <div className="painel-cabecalho">
                <div>
                  <p className="sobre-titulo">Novembro de 2026 · amostra fictícia</p>
                  <h2>{clinico ? "Meus indicadores" : "Acompanhamento da clínica"}</h2>
                </div>
              </div>
              <div className="indicadores-grade">
                {[
                  ["Pacientes ativos", String(new Set(escopo.map((s) => s.paciente)).size)],
                  ["Sessões na semana", String(escopo.length)],
                  ["Taxa de faltas", "0%"],
                  ["Ocupação ilustrativa", "60%"],
                ].map(([nome, valor]) => (
                  <div key={nome}>
                    <span>{nome}</span>
                    <strong>{valor}</strong>
                  </div>
                ))}
              </div>
              <div className="ocupacao-previa">
                <h3>Ocupação ao longo da semana</h3>
                {dias.map((d, i) => (
                  <div key={d.numero}>
                    <span>{d.nome}</span>
                    <meter
                      min={0}
                      max={100}
                      value={[40, 80, 50, 70, 60][i]}
                      aria-label={`Ocupação ilustrativa de ${d.longo}`}
                    />
                    <strong>{[40, 80, 50, 70, 60][i]}%</strong>
                  </div>
                ))}
              </div>
              <p className="nota-painel">
                Valores apenas para avaliar a apresentação. Fórmulas e denominadores serão definidos
                no módulo de relatórios.
              </p>
            </section>
          ) : tela === "relatorios" ? (
            <section className="painel-conteudo">
              <div className="painel-cabecalho">
                <h2>
                  {perfil === "recepcao"
                    ? "Relatórios operacionais"
                    : clinico
                      ? "Minha produção"
                      : "Relatórios disponíveis"}
                </h2>
              </div>
              <div className="relatorio-previa">
                <h3>
                  {perfil === "financeiro" ? "Recebimentos por período" : "Sessões por período"}
                </h3>
                <p>Período, filtros aplicados e totais acompanharão cada arquivo exportado.</p>
                <Botao disabled>Exportar PDF</Botao>
                <p className="nota-painel">
                  Exportação indisponível nesta demonstração. Prontuário e notas privadas não fazem
                  parte destes relatórios.
                </p>
              </div>
            </section>
          ) : (
            <section className="painel-conteudo">
              <div className="painel-cabecalho">
                <h2>Perfis da equipe</h2>
              </div>
              <div className="lista-perfis">
                {Object.values(perfis).map((p) => (
                  <div key={p}>
                    <strong>{p}</strong>
                    <Selo>Exemplo de perfil</Selo>
                  </div>
                ))}
              </div>
              <p className="nota-painel">
                Administrar contas não concede leitura de prontuários ou notas privadas.
              </p>
            </section>
          )}
          <footer className="area-rodape">
            AM Saúde Integrada <span>Psicologia e fisioterapia</span>
          </footer>
        </main>
      </div>
      <Dialogo
        aberto={nova}
        titulo="Nova sessão"
        descricao="Explore o formulário com dados fictícios. Esta prévia não verifica disponibilidade nem grava agendamentos."
        aoFechar={() => setNova(false)}
      >
        <form key={dia} className="formulario-previa" noValidate onSubmit={confirmarPrevia}>
          <label>
            Paciente
            <select
              name="paciente"
              required
              aria-invalid={camposInvalidos.includes("paciente")}
              aria-describedby={camposInvalidos.includes("paciente") ? "erro-previa" : undefined}
            >
              <option value="">Selecione um paciente</option>
              {[...new Set(escopo.map((s) => s.paciente))].map((p) => (
                <option key={p}>{p}</option>
              ))}
            </select>
          </label>
          <label>
            Profissional
            <select name="profissional" defaultValue={clinico ? nomeProprio : profissionais[0]}>
              {(clinico ? [nomeProprio] : profissionais).map((p) => (
                <option key={p}>{p}</option>
              ))}
            </select>
          </label>
          <div className="formulario-dupla">
            <label>
              Data
              <input
                type="date"
                name="data"
                defaultValue={`2026-11-${String(dia).padStart(2, "0")}`}
                required
                aria-invalid={camposInvalidos.includes("data")}
                aria-describedby={camposInvalidos.includes("data") ? "erro-previa" : undefined}
              />
            </label>
            <label>
              Horário
              <input
                type="time"
                name="horario"
                defaultValue="14:00"
                required
                aria-invalid={camposInvalidos.includes("horario")}
                aria-describedby={camposInvalidos.includes("horario") ? "erro-previa" : undefined}
              />
            </label>
          </div>
          <label>
            Repetição
            <select name="repeticao">
              <option>Sessão avulsa</option>
              <option>Semanal · 4 sessões</option>
            </select>
          </label>
          {erroForm && (
            <p className="erro-formulario" role="alert" id="erro-previa">
              {erroForm}
            </p>
          )}
          <div className="dialogo-acoes">
            <Botao aparencia="secundario" onClick={() => setNova(false)}>
              Voltar
            </Botao>
            <Botao type="submit">Confirmar prévia</Botao>
          </div>
        </form>
      </Dialogo>
      <Dialogo
        aberto={Boolean(cancelar)}
        titulo="Cancelar esta sessão?"
        descricao={`${cancelar?.paciente ?? ""} · ${cancelar?.inicio ?? ""}. Em uma série recorrente, as demais datas serão preservadas.`}
        aoFechar={() => setCancelar(null)}
      >
        <p className="ui-descricao">
          Somente esta ocorrência será marcada como cancelada nesta demonstração.
        </p>
        <div className="dialogo-acoes">
          <Botao aparencia="secundario" onClick={() => setCancelar(null)}>
            Manter sessão
          </Botao>
          <Botao
            aparencia="perigo"
            onClick={() => {
              if (cancelar) setCanceladas([...canceladas, cancelar.id]);
              setCancelar(null);
              setMensagem("Cancelamento simulado. Nenhuma sessão real foi alterada.");
            }}
          >
            Simular cancelamento
          </Botao>
        </div>
      </Dialogo>
      <Dialogo
        aberto={Boolean(detalhe)}
        titulo={detalhe ?? "Detalhe"}
        descricao="Exemplo de organização da interface. Nenhum cadastro ou conteúdo clínico real está disponível nesta demonstração."
        aoFechar={() => setDetalhe(null)}
      >
        <div className="registro-previa">
          <h3>
            {detalhe === "Lista de espera"
              ? "Preferências para oferecer uma vaga"
              : "Informações do atendimento"}
          </h3>
          <p>
            {detalhe === "Lista de espera"
              ? "Paciente exemplo · período da tarde · profissional de referência. A oferta de horário será feita pela equipe."
              : "Identificação, histórico e ações autorizadas serão apresentados conforme o perfil e o vínculo do profissional."}
          </p>
        </div>
        <div className="dialogo-acoes">
          <Botao aparencia="secundario" onClick={() => setDetalhe(null)}>
            Fechar
          </Botao>
        </div>
      </Dialogo>
    </div>
  );
}
