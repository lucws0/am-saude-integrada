"use client";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { Botao, Dialogo, Selo } from "@/shared/ui/componentes";
import { FalhaRequisicao, mutacaoJson } from "@/shared/http/cliente";
import {
  criarMensalidadeSchema,
  conferirInicioMensalidade,
  conferirEncerramentoMensalidade,
  ultimoDiaMes,
} from "@/modules/financeiro/domain/mensalidades/contrato";
import { interpretarCentavos, formatarCentavos } from "@/modules/financeiro/domain/precos";
import type { InicialMensalidades } from "@/modules/financeiro/infrastructure/mensalidades-pagina";
import type { criarConsultaMensalidades } from "@/modules/financeiro/application/mensalidades/consultas";
type Opcao = {
  id: string;
  nome: string;
  ativo?: boolean;
  especialidade?: string;
  documentoFinal?: string | null;
};
type Pagina<T> = { itens: T[]; proximo: string | null };
type Detalhe = Awaited<ReturnType<ReturnType<typeof criarConsultaMensalidades>["obter"]>>;
type Criar = ReturnType<typeof criarMensalidadeSchema.parse> & { acao: "criar" };
type Encerrar = {
  acao: "encerrar";
  contratoId: string;
  chavePedido: string;
  encerraEm: string;
  motivo: "solicitacao_paciente" | "alteracao_contratual" | "encerramento_atendimento";
};
type Pedido = Criar | Encerrar;
const civil = (s: string) => s.split("-").reverse().join("/");
const mesCivil = (s: string) => `${s.slice(5, 7)}/${s.slice(0, 4)}`;
const mesISO = (s: string) => {
  if (!/^(0[1-9]|1[0-2])\/\d{4}$/.test(s)) throw new Error("Informe o mês em MM/AAAA.");
  const mes = `${s.slice(3)}-${s.slice(0, 2)}`;
  if (mes < "1900-01" || mes > "9998-12")
    throw new Error("Informe um mês entre 01/1900 e 12/9998.");
  return mes;
};
const digitarMes = (s: string) =>
  s
    .replace(/\D/g, "")
    .slice(0, 6)
    .replace(/^(\d{2})(\d)/, "$1/$2");
const estados = {
  aguardando_inicio: "Início programado",
  vigente: "Vigente",
  encerrado: "Encerrado",
};
async function get<T>(url: string, q: Record<string, string>): Promise<T> {
  const r = await fetch(`${url}?${new URLSearchParams(q)}`, { cache: "no-store" }),
    j = await r.json();
  if (!r.ok) throw new FalhaRequisicao(j.erro ?? "Consulta indisponível.", r.status, j.codigo);
  return j;
}
const consultar = <T,>(q: Record<string, string>) => get<T>("/api/financeiro/mensalidades", q);
const post = <T,>(d: unknown) => mutacaoJson<T>("/api/financeiro/mensalidades", "POST", d);
export function PainelMensalidades({ inicial }: { inicial: InicialMensalidades }) {
  const router = useRouter();
  const [lista, setLista] = useState(inicial.lista),
    [detalhe, setDetalhe] = useState<Detalhe | null>(null);
  const [servicos, setServicos] = useState<Pagina<Opcao>>(inicial.servicos),
    [profissionais, setProfissionais] = useState<Pagina<Opcao>>({ itens: [], proximo: null });
  const [termo, setTermo] = useState(""),
    [buscado, setBuscado] = useState(""),
    [pacientes, setPacientes] = useState<Pagina<Opcao>>({ itens: [], proximo: null }),
    [paciente, setPaciente] = useState<Opcao | null>(null);
  const [responsaveis, setResponsaveis] = useState<Pagina<Opcao>>({ itens: [], proximo: null }),
    [pagador, setPagador] = useState("paciente");
  const [servico, setServico] = useState(""),
    [profissional, setProfissional] = useState(""),
    [valor, setValor] = useState(""),
    [dia, setDia] = useState("5"),
    [inicio, setInicio] = useState(mesCivil(inicial.proximoInicio)),
    [fim, setFim] = useState(""),
    [semFim, setSemFim] = useState(true);
  const [mesEnc, setMesEnc] = useState(""),
    [motivo, setMotivo] = useState<Encerrar["motivo"]>("solicitacao_paciente");
  const [mostrarCadastro, setMostrarCadastro] = useState(true),
    [sujo, setSujo] = useState(false),
    [ocupado, setOcupado] = useState(false),
    [incerto, setIncerto] = useState(false),
    [negado, setNegado] = useState(false),
    [erro, setErro] = useState(""),
    [aviso, setAviso] = useState("");
  const [modal, setModal] = useState<"operacao" | "sair" | null>(null),
    [confirmado, setConfirmado] = useState(false),
    [destino, setDestino] = useState("/acesso");
  const [resumo, setResumo] = useState<{
    acao: Pedido["acao"];
    titulo: string;
    paciente: string;
    pagador: string;
    motivo: string | null;
    atendimento: string;
    periodo: string;
    valor: string;
    efeito: string;
  } | null>(null);
  const pendente = useRef<Pedido | null>(null),
    trava = useRef(false),
    erroRef = useRef<HTMLParagraphElement>(null),
    erroModalRef = useRef<HTMLParagraphElement>(null),
    avisoRef = useRef<HTMLParagraphElement>(null),
    detalheRef = useRef<HTMLHeadingElement>(null);
  const bloqueado = ocupado || incerto || negado,
    temRascunho = sujo || incerto;
  useEffect(() => {
    if (erro) (modal ? erroModalRef : erroRef).current?.focus();
  }, [erro, modal]);
  useEffect(() => {
    if (aviso) avisoRef.current?.focus();
  }, [aviso]);
  useEffect(() => {
    if (detalhe && !modal && !erro) detalheRef.current?.focus();
  }, [detalhe, modal, erro]);
  useEffect(() => {
    if (!temRascunho && !ocupado) return;
    const antes = (e: BeforeUnloadEvent) => e.preventDefault();
    const links = [...document.querySelectorAll<HTMLAnchorElement>("[data-sair-mensalidades]")];
    const sair = (e: MouseEvent) => {
      if (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
      e.preventDefault();
      e.stopPropagation();
      if (trava.current) return;
      setDestino((e.currentTarget as HTMLAnchorElement).getAttribute("href")!);
      setModal("sair");
    };
    window.addEventListener("beforeunload", antes);
    links.forEach((a) => a.addEventListener("click", sair, true));
    return () => {
      window.removeEventListener("beforeunload", antes);
      links.forEach((a) => a.removeEventListener("click", sair, true));
    };
  }, [temRascunho, ocupado]);
  async function executar(fn: () => Promise<void>) {
    if (trava.current || negado) return;
    trava.current = true;
    setOcupado(true);
    setErro("");
    setAviso("");
    try {
      await fn();
    } catch (e) {
      setErro(
        e instanceof TypeError || e instanceof SyntaxError
          ? "Falha de conexão. Seus dados foram preservados. Tente novamente."
          : e instanceof Error
            ? e.message
            : "Não foi possível concluir.",
      );
      if (e instanceof FalhaRequisicao && [401, 403].includes(e.status)) setNegado(true);
    } finally {
      trava.current = false;
      setOcupado(false);
    }
  }
  function mudou() {
    setSujo(true);
    setConfirmado(false);
  }
  async function detalhar(id: string) {
    const d = await consultar<Detalhe>({ tipo: "detalhe", id });
    setDetalhe(d);
    setMesEnc(mesCivil(d.iniciaEm));
    setMotivo("solicitacao_paciente");
  }
  async function buscar(e: FormEvent) {
    e.preventDefault();
    await executar(async () => {
      setPacientes(await post({ acao: "buscar_pacientes", termo }));
      setBuscado(termo);
    });
  }
  async function escolherPaciente(p: Opcao) {
    await executar(async () => {
      const r = await consultar<Pagina<Opcao>>({ tipo: "responsaveis", pacienteId: p.id });
      setPaciente(p);
      setPagador("paciente");
      setResponsaveis(r);
      mudou();
    });
  }
  async function escolherServico(id: string) {
    mudou();
    setServico(id);
    setProfissional("");
    setProfissionais({ itens: [], proximo: null });
    if (id)
      await executar(async () =>
        setProfissionais(
          await get("/api/financeiro/precos", {
            tipo: "opcoes",
            categoria: "profissional",
            servicoId: id,
          }),
        ),
      );
  }
  async function conferir(e: FormEvent) {
    e.preventDefault();
    await executar(async () => {
      if (!paciente || !servico || !profissional)
        throw new Error("Selecione paciente, serviço e profissional.");
      let centavos: number;
      try {
        centavos = interpretarCentavos(valor);
      } catch {
        throw new Error("Informe o valor mensal em reais, por exemplo 600,00.");
      }
      const dados = criarMensalidadeSchema.safeParse({
        chavePedido: crypto.randomUUID(),
        pacienteId: paciente.id,
        servicoId: servico,
        profissionalId: profissional,
        pagador:
          pagador === "paciente"
            ? { tipo: "paciente", pacienteId: paciente.id }
            : { tipo: "responsavel", responsavelId: pagador },
        valorMensalCentavos: centavos,
        diaVencimento: Number(dia),
        iniciaEm: `${mesISO(inicio)}-01`,
        terminaEm: semFim ? null : ultimoDiaMes(mesISO(fim)),
      });
      if (!dados.success)
        throw new Error("Confira valor positivo, vencimento de 1 a 31 e meses da vigência.");
      conferirInicioMensalidade(dados.data.iniciaEm, inicial.hoje);
      pendente.current = { acao: "criar", ...dados.data };
      setResumo({
        acao: "criar",
        titulo: "Conferir contrato de mensalidade",
        paciente: paciente.nome,
        pagador:
          pagador === "paciente"
            ? paciente.nome
            : (responsaveis.itens.find((p) => p.id === pagador)?.nome ?? "Responsável selecionado"),
        motivo: null,
        atendimento: `${servicos.itens.find((s) => s.id === servico)?.nome} · ${profissionais.itens.find((p) => p.id === profissional)?.nome}`,
        periodo: `De ${civil(dados.data.iniciaEm)} ${dados.data.terminaEm ? `até ${civil(dados.data.terminaEm)}` : "sem fim programado"}`,
        valor: `${formatarCentavos(centavos)} por mês · vencimento dia ${dia}`,
        efeito:
          "O cadastro registra condições comerciais. A emissão automática de cobranças ainda não está habilitada.",
      });
      setConfirmado(false);
      setModal("operacao");
    });
  }
  async function conferirFim(e: FormEvent) {
    e.preventDefault();
    await executar(async () => {
      if (!detalhe) return;
      const encerraEm = ultimoDiaMes(mesISO(mesEnc));
      conferirEncerramentoMensalidade({
        iniciaEm: detalhe.iniciaEm,
        terminaEm: detalhe.terminaEm,
        encerraEm,
        hoje: inicial.hoje,
      });
      pendente.current = {
        acao: "encerrar",
        contratoId: detalhe.id,
        chavePedido: crypto.randomUUID(),
        encerraEm,
        motivo,
      };
      setResumo({
        acao: "encerrar",
        titulo: "Conferir encerramento da mensalidade",
        paciente: detalhe.pacienteNome,
        pagador: detalhe.pagador.nome,
        motivo:
          motivo === "solicitacao_paciente"
            ? "Solicitação do paciente"
            : motivo === "alteracao_contratual"
              ? "Alteração contratual"
              : "Encerramento do atendimento",
        atendimento: `${detalhe.servicoNome} · ${detalhe.profissionalNome}`,
        periodo: `Fim da cobertura: ${civil(encerraEm)}`,
        valor: formatarCentavos(detalhe.valorMensalCentavos) + " por mês",
        efeito:
          encerraEm < detalhe.iniciaEm
            ? "Cancelamento antes do início: nenhuma competência será coberta. O contrato e os lançamentos existentes serão preservados."
            : "O mês escolhido permanece coberto integralmente. Meses posteriores deixam de ter cobertura; dívidas e pagamentos existentes serão preservados.",
      });
      setConfirmado(false);
      setModal("operacao");
    });
  }
  async function salvar() {
    await executar(async () => {
      const d = pendente.current;
      if (!d || (!confirmado && !incerto)) return;
      let r: { id: string };
      try {
        r = await post(d);
      } catch (e) {
        if (!(e instanceof FalhaRequisicao) || e.status >= 500) setIncerto(true);
        throw e;
      }
      pendente.current = null;
      setIncerto(false);
      setModal(null);
      setConfirmado(false);
      if (d.acao === "criar") {
        setSujo(false);
        setPaciente(null);
        setTermo("");
        setBuscado("");
        setPacientes({ itens: [], proximo: null });
        setResponsaveis({ itens: [], proximo: null });
        setServico("");
        setProfissional("");
        setValor("");
        setDia("5");
        setInicio(mesCivil(inicial.proximoInicio));
        setFim("");
        setSemFim(true);
        setMostrarCadastro(false);
      }
      setAviso(
        d.acao === "criar"
          ? "Contrato cadastrado. Nenhuma cobrança foi emitida."
          : "Encerramento registrado. Histórico, dívidas e pagamentos preservados.",
      );
      setLista(await consultar({ tipo: "lista" }));
      await detalhar(d.acao === "criar" ? r.id : d.contratoId);
    });
  }
  const servicosPsi = servicos.itens.filter((s) => s.ativo && s.especialidade === "psicologia");
  return (
    <div className="painel-precos painel-pacotes painel-mensalidades" aria-busy={ocupado}>
      {erro && (
        <p className="erro-pacotes" role="alert" tabIndex={-1} ref={erroRef}>
          {erro}
        </p>
      )}
      {aviso && (
        <p className="aviso-pacotes" role="status" tabIndex={-1} ref={avisoRef}>
          {aviso}
        </p>
      )}
      {negado && (
        <p>
          Seu acesso mudou ou expirou. <a href="/login">Entre novamente</a> para continuar.
        </p>
      )}
      {incerto && !modal && (
        <div className="orientacao-precos">
          <p role="status">
            Uma operação ainda não foi confirmada. Retome o mesmo pedido antes de iniciar outro.
          </p>
          <Botao disabled={ocupado || negado} onClick={() => setModal("operacao")}>
            Retomar operação não confirmada
          </Botao>
        </div>
      )}
      <p className="orientacao-precos">
        Mês civil completo, sem proporcionalidade automática. O vencimento usa o último dia do mês
        quando o dia escolhido não existe. O cadastro não emite cobrança.
      </p>
      {!mostrarCadastro && (
        <Botao disabled={bloqueado} onClick={() => setMostrarCadastro(true)}>
          Novo contrato de mensalidade
        </Botao>
      )}
      <div className="pacotes-grade" data-venda-fechada={!mostrarCadastro}>
        {mostrarCadastro && (
          <section className="editor-precos" aria-labelledby="novo-contrato">
            <h2 id="novo-contrato">Novo contrato</h2>
            <form onSubmit={buscar}>
              <label htmlFor="busca-mensal">Buscar paciente</label>
              <div className="pacotes-busca">
                <input
                  id="busca-mensal"
                  value={termo}
                  disabled={bloqueado}
                  maxLength={80}
                  onChange={(e) => setTermo(e.target.value)}
                />
                <Botao type="submit" disabled={bloqueado || termo.trim().length < 2}>
                  Buscar
                </Botao>
              </div>
            </form>
            <div className="pacotes-resultados">
              {buscado && !pacientes.itens.length && <p>Nenhum paciente encontrado.</p>}
              <ul>
                {pacientes.itens.map((p) => (
                  <li key={p.id}>
                    <Botao
                      aparencia="secundario"
                      disabled={bloqueado}
                      onClick={() => escolherPaciente(p)}
                    >
                      Selecionar {p.nome}
                      {p.documentoFinal ? ` · documento final ${p.documentoFinal}` : ""}
                    </Botao>
                  </li>
                ))}
              </ul>
              {pacientes.proximo && (
                <Botao
                  aparencia="discreto"
                  disabled={bloqueado}
                  onClick={() =>
                    executar(async () => {
                      const r = await post<Pagina<Opcao>>({
                        acao: "buscar_pacientes",
                        termo: buscado,
                        depois: pacientes.proximo,
                      });
                      setPacientes({ itens: [...pacientes.itens, ...r.itens], proximo: r.proximo });
                    })
                  }
                >
                  Mais pacientes
                </Botao>
              )}
            </div>
            {paciente && (
              <p className="pacotes-paciente">
                Paciente selecionado: <strong>{paciente.nome}</strong>
              </p>
            )}
            <form onSubmit={conferir}>
              <fieldset disabled={bloqueado}>
                <legend>Condições mensais</legend>
                <div className="pacotes-campos">
                  <div>
                    <label htmlFor="servico-mensal">Serviço de psicologia</label>
                    <select
                      id="servico-mensal"
                      value={servico}
                      onChange={(e) => escolherServico(e.target.value)}
                    >
                      <option value="">Selecione o serviço</option>
                      {servicosPsi.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.nome}
                        </option>
                      ))}
                    </select>
                    {servicos.proximo && (
                      <Botao
                        aparencia="discreto"
                        onClick={() =>
                          executar(async () => {
                            const r = await get<Pagina<Opcao>>("/api/financeiro/precos", {
                              tipo: "opcoes",
                              categoria: "servico",
                              depois: servicos.proximo!,
                            });
                            setServicos({
                              itens: [...servicos.itens, ...r.itens],
                              proximo: r.proximo,
                            });
                          })
                        }
                      >
                        Mais serviços
                      </Botao>
                    )}
                  </div>
                  <div>
                    <label htmlFor="profissional-mensal">Profissional</label>
                    <select
                      id="profissional-mensal"
                      disabled={!servico || bloqueado}
                      value={profissional}
                      onChange={(e) => {
                        setProfissional(e.target.value);
                        mudou();
                      }}
                    >
                      <option value="">Selecione o profissional</option>
                      {profissionais.itens.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.nome}
                        </option>
                      ))}
                    </select>
                    {profissionais.proximo && (
                      <Botao
                        aparencia="discreto"
                        onClick={() =>
                          executar(async () => {
                            const r = await get<Pagina<Opcao>>("/api/financeiro/precos", {
                              tipo: "opcoes",
                              categoria: "profissional",
                              servicoId: servico,
                              depois: profissionais.proximo!,
                            });
                            setProfissionais({
                              itens: [...profissionais.itens, ...r.itens],
                              proximo: r.proximo,
                            });
                          })
                        }
                      >
                        Mais profissionais
                      </Botao>
                    )}
                  </div>
                  <div>
                    <label htmlFor="pagador-mensal">Pagador</label>
                    <select
                      id="pagador-mensal"
                      disabled={!paciente || bloqueado}
                      value={pagador}
                      onChange={(e) => {
                        setPagador(e.target.value);
                        mudou();
                      }}
                    >
                      <option value="paciente">Paciente titular</option>
                      {responsaveis.itens.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.nome} (responsável)
                        </option>
                      ))}
                    </select>
                    {responsaveis.proximo && paciente && (
                      <Botao
                        aparencia="discreto"
                        onClick={() =>
                          executar(async () => {
                            const r = await consultar<Pagina<Opcao>>({
                              tipo: "responsaveis",
                              pacienteId: paciente.id,
                              depois: responsaveis.proximo!,
                            });
                            setResponsaveis({
                              itens: [...responsaveis.itens, ...r.itens],
                              proximo: r.proximo,
                            });
                          })
                        }
                      >
                        Mais responsáveis
                      </Botao>
                    )}
                  </div>
                  <div>
                    <label htmlFor="valor-mensal">Valor mensal (R$)</label>
                    <input
                      id="valor-mensal"
                      inputMode="decimal"
                      value={valor}
                      placeholder="600,00"
                      maxLength={20}
                      onChange={(e) => {
                        setValor(e.target.value);
                        mudou();
                      }}
                    />
                  </div>
                  <div>
                    <label htmlFor="vencimento-mensal">Dia do vencimento</label>
                    <input
                      id="vencimento-mensal"
                      type="number"
                      min={1}
                      max={31}
                      value={dia}
                      onChange={(e) => {
                        setDia(e.target.value);
                        mudou();
                      }}
                    />
                  </div>
                  <div>
                    <label htmlFor="inicio-mensal">Mês de início</label>
                    <input
                      id="inicio-mensal"
                      inputMode="numeric"
                      value={inicio}
                      placeholder="MM/AAAA"
                      maxLength={7}
                      onChange={(e) => {
                        setInicio(digitarMes(e.target.value));
                        mudou();
                      }}
                    />
                    <small>
                      A partir de {mesCivil(inicial.proximoInicio)}; primeiro dia do mês.
                    </small>
                  </div>
                  <div>
                    <label htmlFor="fim-mensal">Último mês de cobertura</label>
                    <input
                      id="fim-mensal"
                      inputMode="numeric"
                      disabled={semFim || bloqueado}
                      value={fim}
                      placeholder="MM/AAAA"
                      maxLength={7}
                      onChange={(e) => {
                        setFim(digitarMes(e.target.value));
                        mudou();
                      }}
                    />
                  </div>
                </div>
                <label className="pacotes-check">
                  <input
                    type="checkbox"
                    checked={semFim}
                    onChange={(e) => {
                      setSemFim(e.target.checked);
                      mudou();
                    }}
                  />
                  Sem fim programado
                </label>
              </fieldset>
              <Botao type="submit" disabled={bloqueado || !paciente}>
                Conferir contrato
              </Botao>
            </form>
          </section>
        )}
        <section className="editor-precos" aria-labelledby="contratos">
          <div className="pacotes-topo">
            <h2 id="contratos">Contratos cadastrados</h2>
            <Botao
              aparencia="secundario"
              disabled={bloqueado}
              onClick={() => executar(async () => setLista(await consultar({ tipo: "lista" })))}
            >
              Atualizar lista
            </Botao>
          </div>
          <p>Mais recentes primeiro. Abra para conferir a vigência e o encerramento.</p>
          {!lista.itens.length ? (
            <p className="pacotes-vazio">Nenhum contrato cadastrado.</p>
          ) : (
            <ul className="pacotes-lista">
              {lista.itens.map((c) => (
                <li key={c.id}>
                  <Botao
                    aparencia="secundario"
                    disabled={bloqueado}
                    aria-current={detalhe?.id === c.id ? "true" : undefined}
                    aria-label={`Consultar mensalidade de ${c.pacienteNome} — início ${civil(c.iniciaEm)}`}
                    onClick={() =>
                      executar(async () => {
                        await detalhar(c.id);
                        if (!sujo) setMostrarCadastro(false);
                      })
                    }
                  >
                    <strong>{c.pacienteNome}</strong>
                    <span>
                      {c.servicoNome} · {c.profissionalNome}
                    </span>
                    <span>Mensalidade: {formatarCentavos(c.valorMensalCentavos)} por mês</span>
                    <span>Situação: {estados[c.estado]}</span>
                  </Botao>
                </li>
              ))}
            </ul>
          )}
          {lista.proximo && (
            <Botao
              aparencia="secundario"
              disabled={bloqueado}
              onClick={() =>
                executar(async () => {
                  const r = await consultar<InicialMensalidades["lista"]>({
                    tipo: "lista",
                    depois: lista.proximo!,
                  });
                  setLista({ itens: [...lista.itens, ...r.itens], proximo: r.proximo });
                })
              }
            >
              Mais contratos
            </Botao>
          )}
        </section>
      </div>
      {detalhe && (
        <section className="editor-precos pacotes-detalhe">
          <div className="pacotes-topo">
            <h2 ref={detalheRef} tabIndex={-1}>
              Contrato de {detalhe.pacienteNome}
            </h2>
            <Selo>{estados[detalhe.estado]}</Selo>
          </div>
          <dl className="pacotes-ajuste-contexto">
            <div>
              <dt>Atendimento</dt>
              <dd>
                {detalhe.servicoNome} · {detalhe.profissionalNome}
              </dd>
            </div>
            <div>
              <dt>Valor contratado</dt>
              <dd>
                {formatarCentavos(detalhe.valorMensalCentavos)} por mês · vencimento dia{" "}
                {detalhe.diaVencimento}
              </dd>
            </div>
            <div>
              <dt>Vigência</dt>
              <dd>
                {detalhe.fimEfetivo && detalhe.fimEfetivo < detalhe.iniciaEm
                  ? `Sem cobertura: cancelamento anterior ao início previsto em ${civil(detalhe.iniciaEm)}.`
                  : `${civil(detalhe.iniciaEm)} até ${detalhe.fimEfetivo ? civil(detalhe.fimEfetivo) : "encerramento a definir"}`}
              </dd>
            </div>
            <div>
              <dt>Pagador</dt>
              <dd>{detalhe.pagador.nome}</dd>
            </div>
          </dl>
          {detalhe.encerramento && (
            <p>
              Encerramento registrado para {civil(detalhe.encerramento.encerraEm)}.{" "}
              {detalhe.encerramento.encerraEm < detalhe.iniciaEm
                ? "Cancelado antes do início, sem competências cobertas."
                : "O histórico foi preservado."}
            </p>
          )}
          <h3>Primeira competência prevista</h3>
          {detalhe.competenciaPrevista ? (
            <>
              <dl className="mensalidade-competencia">
                <div>
                  <dt>Competência prevista</dt>
                  <dd>{mesCivil(detalhe.competenciaPrevista.iniciaEm)}</dd>
                </div>
                <div>
                  <dt>Valor previsto</dt>
                  <dd>{formatarCentavos(detalhe.competenciaPrevista.valorCentavos)}</dd>
                </div>
                <div>
                  <dt>Vencimento previsto</dt>
                  <dd>{civil(detalhe.competenciaPrevista.vencimento)}</dd>
                </div>
              </dl>
              <p className="ajuda-mensalidade">
                Previsão contratual; não comprova emissão ou pagamento.
              </p>
            </>
          ) : (
            <p>Nenhuma competência coberta após o cancelamento anterior ao início.</p>
          )}
          {!detalhe.encerramento && detalhe.estado !== "encerrado" && (
            <form onSubmit={conferirFim}>
              <fieldset disabled={bloqueado}>
                <legend>Programar encerramento</legend>
                <div className="pacotes-campos">
                  <div>
                    <label htmlFor="mes-encerramento">Último mês coberto</label>
                    <input
                      id="mes-encerramento"
                      inputMode="numeric"
                      value={mesEnc}
                      placeholder="MM/AAAA"
                      maxLength={7}
                      onChange={(e) => setMesEnc(digitarMes(e.target.value))}
                    />
                  </div>
                  <div>
                    <label htmlFor="motivo-encerramento">Motivo do encerramento</label>
                    <select
                      id="motivo-encerramento"
                      value={motivo}
                      onChange={(e) => setMotivo(e.target.value as Encerrar["motivo"])}
                    >
                      <option value="solicitacao_paciente">Solicitação do paciente</option>
                      <option value="alteracao_contratual">Alteração contratual</option>
                      <option value="encerramento_atendimento">Encerramento do atendimento</option>
                    </select>
                  </div>
                </div>
                <p>
                  Escolha o fim de um mês atual ou futuro. Para cancelar antes do início, use o mês
                  imediatamente anterior ao início do contrato.
                </p>
              </fieldset>
              <Botao aparencia="secundario" type="submit" disabled={bloqueado}>
                Conferir encerramento
              </Botao>
            </form>
          )}
          <Botao
            aparencia="discreto"
            disabled={bloqueado}
            onClick={() => executar(() => detalhar(detalhe.id))}
          >
            Atualizar contrato
          </Botao>
        </section>
      )}
      <Dialogo
        aberto={modal !== null}
        titulo={modal === "sair" ? "Sair deste rascunho?" : (resumo?.titulo ?? "Conferir operação")}
        descricao={
          modal === "sair"
            ? "Há dados ainda não concluídos nesta tela."
            : "Confira os dados e o efeito antes de confirmar."
        }
        aoFechar={() => {
          if (!ocupado) {
            setModal(null);
            if (!incerto) pendente.current = null;
          }
        }}
      >
        {erro && (
          <p ref={erroModalRef} tabIndex={-1} role="alert" className="erro-pacotes">
            {erro}
          </p>
        )}
        {modal === "sair" ? (
          <>
            <p>
              {incerto
                ? "Uma operação pode já estar registrada. Consulte o contrato após entrar novamente antes de repetir."
                : "Você perderá os dados que ainda não cadastrou."}
            </p>
            <div className="pacotes-acoes">
              <Botao aparencia="secundario" onClick={() => setModal(null)}>
                Continuar nesta tela
              </Botao>
              <Botao aparencia="perigo" onClick={() => router.push(destino)}>
                Sair e descartar rascunho
              </Botao>
            </div>
          </>
        ) : (
          <>
            {resumo && (
              <>
                <dl className="pacotes-ajuste-contexto">
                  <div>
                    <dt>Paciente</dt>
                    <dd>{resumo.paciente}</dd>
                  </div>
                  <div>
                    <dt>Atendimento</dt>
                    <dd>{resumo.atendimento}</dd>
                  </div>
                  <div>
                    <dt>Pagador</dt>
                    <dd>{resumo.pagador}</dd>
                  </div>
                  {resumo.motivo && (
                    <div>
                      <dt>Motivo do encerramento</dt>
                      <dd>{resumo.motivo}</dd>
                    </div>
                  )}
                  <div>
                    <dt>Condições</dt>
                    <dd>{resumo.periodo}</dd>
                    <dd>{resumo.valor}</dd>
                  </div>
                </dl>
                <p>{resumo.efeito}</p>
              </>
            )}
            {incerto && (
              <p role="status">
                Resposta não confirmada. Reenvie o mesmo pedido para evitar duplicidade.
              </p>
            )}
            <label className="pacotes-check">
              <input
                type="checkbox"
                checked={confirmado}
                disabled={ocupado || incerto || negado}
                onChange={(e) => setConfirmado(e.target.checked)}
              />
              Conferi paciente, pagador, vigência, valor e efeito desta operação
            </label>
            <Botao disabled={ocupado || negado || (!confirmado && !incerto)} onClick={salvar}>
              {incerto
                ? "Reenviar mesmo pedido"
                : resumo?.acao === "encerrar"
                  ? "Confirmar encerramento"
                  : "Confirmar cadastro"}
            </Botao>
          </>
        )}
      </Dialogo>
    </div>
  );
}
