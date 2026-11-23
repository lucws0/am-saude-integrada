"use client";
import { useState, type FormEvent } from "react";
import type {
  PaginaConfiguracao,
  DisponibilidadeAgenda,
} from "@/modules/agenda/application/configuracao";
import {
  horarioMinutos,
  minutosHorario,
  semanaSchema,
  janelasSchema,
} from "@/modules/agenda/domain/configuracao";
import { dataCivil } from "@/modules/pacientes/domain/datas";
import { mutacaoJson } from "@/shared/http/cliente";
import { Botao, Selo } from "@/shared/ui/componentes";
type Tipo = "servico" | "sala" | "profissional";
type Item = PaginaConfiguracao["itens"][number];
type Janela = { dia: number; inicio: string; fim: string };
const dias = [
  "Domingo",
  "Segunda-feira",
  "Terça-feira",
  "Quarta-feira",
  "Quinta-feira",
  "Sexta-feira",
  "Sábado",
];
const titulos = { servico: "Serviços", sala: "Salas", profissional: "Disponibilidade" };
export function Configuracao({ inicial }: { inicial: PaginaConfiguracao }) {
  const [pagina, setPagina] = useState(inicial),
    [tipo, setTipo] = useState<Tipo>("servico"),
    [ocupado, setOcupado] = useState(false),
    [erro, setErro] = useState(""),
    [mensagem, setMensagem] = useState("");
  const [editor, setEditor] = useState<"servico" | "sala" | "semana" | "excecao" | null>(null),
    [id, setId] = useState<string | undefined>(),
    [versao, setVersao] = useState(0);
  const [form, setForm] = useState({
    nome: "",
    especialidade: "psicologia",
    modalidade: "presencial",
    duracaoMin: 50,
    ativo: true,
  });
  const [profissional, setProfissional] = useState<Item | null>(null),
    [disponibilidade, setDisponibilidade] = useState<DisponibilidadeAgenda | null>(null),
    [data, setData] = useState(dataCivil(new Date())),
    [janelas, setJanelas] = useState<Janela[]>([]),
    [avancou, setAvancou] = useState(false);
  const url = "/api/agenda/configuracao";
  const focar = () => requestAnimationFrame(() => document.getElementById("config-erro")?.focus());
  async function ler<T>(caminho: string) {
    const r = await fetch(caminho, { cache: "no-store" });
    const d = await r.json();
    if (!r.ok) throw new Error(d.erro);
    return d as T;
  }
  async function listar(t: Tipo, depois?: string) {
    setOcupado(true);
    setErro("");
    try {
      const p = await ler<PaginaConfiguracao>(
        `${url}?${new URLSearchParams({ tipo: t, ...(depois ? { depois } : {}) })}`,
      );
      setPagina(p);
      setTipo(t);
      setAvancou(Boolean(depois));
      setProfissional(null);
      setDisponibilidade(null);
    } catch (e) {
      setErro(e instanceof Error ? e.message : "Não foi possível consultar.");
    } finally {
      setOcupado(false);
    }
  }
  async function consultar(p: Item, d = data) {
    setOcupado(true);
    setErro("");
    try {
      setDisponibilidade(
        await ler<DisponibilidadeAgenda>(
          `${url}/profissionais/${p.id}?${new URLSearchParams({ inicio: d, fim: d })}`,
        ),
      );
      setProfissional(p);
      setData(d);
    } catch (e) {
      setErro(e instanceof Error ? e.message : "Não foi possível abrir os horários.");
    } finally {
      setOcupado(false);
    }
  }
  function abrir(item?: Item) {
    setEditor(tipo as "servico" | "sala");
    setId(item?.id);
    setVersao(item?.versao ?? 0);
    setErro("");
    setMensagem("");
    setForm({
      nome: item?.nome ?? "",
      especialidade: item && "especialidade" in item ? item.especialidade : "psicologia",
      modalidade: item && "modalidade" in item ? item.modalidade : "presencial",
      duracaoMin: item && "duracaoMin" in item ? item.duracaoMin : 50,
      ativo: item?.ativo ?? true,
    });
    requestAnimationFrame(() => document.getElementById("config-nome")?.focus());
  }
  function editarHorarios(excecao = false) {
    if (!disponibilidade) return;
    setEditor(excecao ? "excecao" : "semana");
    setErro("");
    const e = disponibilidade.excecoes[0];
    setVersao(excecao ? (e?.versao ?? 0) : disponibilidade.versao);
    setJanelas(
      excecao
        ? janelasSchema
            .parse(e?.janelas ?? [])
            .map((j) => ({ dia: 0, inicio: horarioMinutos(j.inicio), fim: horarioMinutos(j.fim) }))
        : semanaSchema.parse(disponibilidade.semana).map((j) => ({
            dia: j.dia,
            inicio: horarioMinutos(j.inicio),
            fim: horarioMinutos(j.fim),
          })),
    );
  }
  async function salvar(e: FormEvent) {
    e.preventDefault();
    setOcupado(true);
    setErro("");
    setMensagem("");
    try {
      const entrada =
        editor === "servico" || editor === "sala"
          ? {
              acao: `salvar_${editor}`,
              id,
              versao,
              dados: editor === "servico" ? form : { nome: form.nome, ativo: form.ativo },
            }
          : editor === "semana"
            ? {
                acao: "salvar_semana",
                profissionalId: profissional!.id,
                versao,
                semana: janelas.map((j) => ({
                  ...j,
                  inicio: minutosHorario(j.inicio),
                  fim: minutosHorario(j.fim),
                })),
              }
            : {
                acao: "salvar_excecao",
                profissionalId: profissional!.id,
                versao,
                data,
                janelas: janelas.map(({ inicio, fim }) => ({
                  inicio: minutosHorario(inicio),
                  fim: minutosHorario(fim),
                })),
              };
      await mutacaoJson(url, "PATCH", entrada);
      setEditor(null);
      if (editor === "servico" || editor === "sala") await listar(tipo);
      else await consultar(profissional!);
      setMensagem("Configuração salva. Sessões existentes permanecem com seus dados originais.");
    } catch (e) {
      setErro(e instanceof Error ? e.message : "Não foi possível salvar.");
      focar();
    } finally {
      setOcupado(false);
    }
  }
  function ajustar(n: number, campo: keyof Janela, valor: number | string) {
    setJanelas((a) => a.map((j, i) => (i === n ? { ...j, [campo]: valor } : j)));
  }
  const bloqueado = ocupado || Boolean(editor);
  return (
    <div className="config-agenda">
      <div className="abas-config" role="group" aria-label="Cadastros da agenda">
        {(["servico", "sala", "profissional"] as const).map((t) => (
          <Botao
            key={t}
            aparencia={tipo === t ? "primario" : "secundario"}
            aria-pressed={tipo === t}
            disabled={bloqueado}
            onClick={() => listar(t)}
          >
            {titulos[t]}
          </Botao>
        ))}
      </div>
      {!pagina.podeEditar && (
        <p className="vazio-apoio">
          Consulta conforme seu perfil. A administração mantém estes cadastros.
        </p>
      )}
      {erro && (
        <p id="config-erro" tabIndex={-1} role="alert" className="aviso-apoio">
          {erro}
        </p>
      )}
      {mensagem && (
        <p role="status" className="retorno-arquivos">
          {mensagem}
        </p>
      )}
      <div className="grade-pacientes">
        <section aria-labelledby="lista-config-titulo">
          <div className="titulo-apoio">
            <h2 id="lista-config-titulo">{titulos[tipo]}</h2>
            {pagina.podeEditar && tipo !== "profissional" && (
              <Botao disabled={bloqueado} onClick={() => abrir()}>
                Novo {tipo === "servico" ? "serviço" : "cadastro de sala"}
              </Botao>
            )}
          </div>
          {!pagina.itens.length && (
            <p className="vazio-arquivos">
              Nenhum cadastro nesta página.{" "}
              {tipo === "profissional"
                ? "Cadastre profissionais na equipe para organizar seus horários."
                : "Inclua o primeiro cadastro para preparar a agenda."}
            </p>
          )}
          <ul className="lista-apoio">
            {pagina.itens.map((item) => (
              <li key={item.id}>
                <strong>{item.nome}</strong>
                <Selo tom={item.ativo ? "sucesso" : "neutro"}>
                  {item.ativo ? "Ativo" : "Inativo"}
                </Selo>
                {"duracaoMin" in item && (
                  <span>
                    {item.duracaoMin} min · {item.especialidade} · {item.modalidade}
                  </span>
                )}
                {(tipo === "profissional" || pagina.podeEditar) && (
                  <Botao
                    aparencia="secundario"
                    disabled={bloqueado}
                    aria-label={`${tipo === "profissional" ? "Consultar horários" : "Editar cadastro"} · ${item.nome}`}
                    onClick={() => (tipo === "profissional" ? consultar(item) : abrir(item))}
                  >
                    {tipo === "profissional" ? "Consultar horários" : "Editar cadastro"}
                  </Botao>
                )}
              </li>
            ))}
          </ul>
          <div className="acoes-paciente">
            {avancou && (
              <Botao aparencia="discreto" disabled={bloqueado} onClick={() => listar(tipo)}>
                Primeira página
              </Botao>
            )}
            {pagina.depois && (
              <Botao
                aparencia="secundario"
                disabled={bloqueado}
                onClick={() => listar(tipo, pagina.depois!)}
              >
                Mais cadastros
              </Botao>
            )}
          </div>
        </section>
        <section
          className="painel-paciente"
          aria-label="Detalhe da configuração"
          aria-busy={ocupado}
        >
          {editor ? (
            <form onSubmit={salvar}>
              <h2>
                {editor === "servico"
                  ? "Dados do serviço"
                  : editor === "sala"
                    ? "Dados da sala"
                    : editor === "semana"
                      ? "Semana de trabalho"
                      : "Exceção do dia"}
              </h2>
              <fieldset disabled={ocupado} className="vinc-campos">
                <legend className="sr-only">Campos da configuração</legend>
                {editor === "servico" || editor === "sala" ? (
                  <>
                    <div className="campo-paciente campo-amplo">
                      <label htmlFor="config-nome">Nome</label>
                      <input
                        id="config-nome"
                        required
                        minLength={2}
                        maxLength={editor === "sala" ? 80 : 100}
                        value={form.nome}
                        onChange={(e) => setForm({ ...form, nome: e.target.value })}
                      />
                    </div>
                    {editor === "servico" && (
                      <>
                        <div className="campo-paciente">
                          <label htmlFor="config-especialidade">Especialidade</label>
                          <select
                            id="config-especialidade"
                            value={form.especialidade}
                            onChange={(e) => setForm({ ...form, especialidade: e.target.value })}
                          >
                            <option value="psicologia">Psicologia</option>
                            <option value="fisioterapia">Fisioterapia</option>
                          </select>
                        </div>
                        <div className="campo-paciente">
                          <label htmlFor="config-modalidade">Modalidade</label>
                          <select
                            id="config-modalidade"
                            value={form.modalidade}
                            onChange={(e) => setForm({ ...form, modalidade: e.target.value })}
                          >
                            <option value="presencial">Presencial</option>
                            <option value="online">Online</option>
                            <option value="ambas">Presencial e online</option>
                          </select>
                        </div>
                        <div className="campo-paciente">
                          <label htmlFor="config-duracao">Duração padrão (minutos)</label>
                          <input
                            id="config-duracao"
                            type="number"
                            min={5}
                            max={240}
                            required
                            value={form.duracaoMin}
                            onChange={(e) =>
                              setForm({ ...form, duracaoMin: Number(e.target.value) })
                            }
                          />
                        </div>
                      </>
                    )}
                    <label className="config-ativo">
                      <input
                        type="checkbox"
                        checked={form.ativo}
                        onChange={(e) => setForm({ ...form, ativo: e.target.checked })}
                      />{" "}
                      Cadastro ativo
                    </label>
                  </>
                ) : (
                  <>
                    <p>
                      Horários locais de {disponibilidade?.fusoHorario}.{" "}
                      {editor === "excecao"
                        ? `A data ${data.split("-").reverse().join("/")} substitui integralmente a semana. Sem janelas, o dia fica fechado.`
                        : "Sem janelas cadastradas, não há disponibilidade regular."}
                    </p>
                    <p className="vazio-apoio">
                      Use HH:mm, por exemplo 09:00. Para terminar à meia-noite, informe 24:00 no
                      fim.
                    </p>
                    <div className="janelas-config campo-amplo">
                      {janelas.map((j, n) => (
                        <div className="janela-config" key={n}>
                          {editor === "semana" && (
                            <div className="campo-paciente">
                              <label htmlFor={`dia-${n}`}>Dia da semana {n + 1}</label>
                              <select
                                id={`dia-${n}`}
                                value={j.dia}
                                onChange={(e) => ajustar(n, "dia", Number(e.target.value))}
                              >
                                {dias.map((d, i) => (
                                  <option key={d} value={i}>
                                    {d}
                                  </option>
                                ))}
                              </select>
                            </div>
                          )}
                          {(["inicio", "fim"] as const).map((c) => (
                            <div className="campo-paciente" key={c}>
                              <label htmlFor={`${c}-${n}`}>
                                {c === "inicio" ? "Início" : "Fim"} da janela {n + 1}
                              </label>
                              <input
                                id={`${c}-${n}`}
                                type="text"
                                inputMode="numeric"
                                pattern="[0-9]{2}:[0-9]{2}"
                                required
                                value={j[c]}
                                onChange={(e) => ajustar(n, c, e.target.value)}
                              />
                            </div>
                          ))}
                          <Botao
                            aparencia="discreto"
                            onClick={() => setJanelas(janelas.filter((_, i) => i !== n))}
                          >
                            Remover janela {n + 1}
                          </Botao>
                        </div>
                      ))}
                    </div>
                    <Botao
                      aparencia="secundario"
                      disabled={janelas.length >= (editor === "semana" ? 28 : 8)}
                      onClick={() =>
                        setJanelas([...janelas, { dia: 1, inicio: "08:00", fim: "12:00" }])
                      }
                    >
                      Adicionar janela
                    </Botao>
                  </>
                )}
                <div className="acoes-paciente">
                  <Botao type="submit">Salvar configuração</Botao>
                  <Botao
                    aparencia="discreto"
                    onClick={() => {
                      setEditor(null);
                      setErro("");
                    }}
                  >
                    Cancelar edição
                  </Botao>
                </div>
              </fieldset>
            </form>
          ) : profissional && disponibilidade ? (
            <>
              <h2>{profissional.nome}</h2>
              <p className="vazio-apoio">
                Fuso: {disponibilidade.fusoHorario}. Exceções do dia substituem a semana.
              </p>
              <h3>Semana regular</h3>
              <ul className="lista-apoio">
                {semanaSchema.parse(disponibilidade.semana).map((j, i) => (
                  <li key={i}>
                    {dias[j.dia]} · {horarioMinutos(j.inicio)}–{horarioMinutos(j.fim)}
                  </li>
                ))}
              </ul>
              {!semanaSchema.parse(disponibilidade.semana).length && (
                <p className="vazio-arquivos">Semana ainda não configurada.</p>
              )}
              {pagina.podeEditar && (
                <Botao disabled={ocupado} onClick={() => editarHorarios()}>
                  Editar semana
                </Botao>
              )}
              <h3>Exceção por data</h3>
              <div className="campo-paciente">
                <label htmlFor="config-data">Consultar data</label>
                <input
                  id="config-data"
                  type="date"
                  value={data}
                  disabled={ocupado}
                  onChange={(e) => {
                    if (e.target.value) void consultar(profissional, e.target.value);
                  }}
                />
              </div>
              {disponibilidade.excecoes.length ? (
                <p>
                  {janelasSchema.parse(disponibilidade.excecoes[0].janelas).length
                    ? janelasSchema
                        .parse(disponibilidade.excecoes[0].janelas)
                        .map((j) => `${horarioMinutos(j.inicio)}–${horarioMinutos(j.fim)}`)
                        .join(" · ")
                    : "Dia fechado por exceção."}
                </p>
              ) : (
                <p className="vazio-apoio">Sem exceção nesta data: vale a semana regular.</p>
              )}
              {pagina.podeEditar && (
                <Botao disabled={ocupado} onClick={() => editarHorarios(true)}>
                  Configurar exceção do dia
                </Botao>
              )}
            </>
          ) : (
            <>
              <h2>Prepare sua agenda</h2>
              <p className="vazio-apoio">
                Escolha um cadastro para editar ou um profissional para consultar a disponibilidade.
                Serviços e salas inativos ficam fora de novas sessões. O agendamento será integrado
                nas próximas tarefas.
              </p>
            </>
          )}
        </section>
      </div>
    </div>
  );
}
