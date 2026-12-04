"use client";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { Botao, Dialogo, Selo } from "@/shared/ui/componentes";
import { FalhaRequisicao, mutacaoJson } from "@/shared/http/cliente";
import { venderPacoteSchema } from "@/modules/financeiro/domain/pacotes/venda";
import { formatarCentavos, centavosSchema } from "@/modules/financeiro/domain/precos";
import type { InicialPacotes } from "@/modules/financeiro/infrastructure/pacotes-pagina";
import type { criarGestaoPacotes } from "@/modules/financeiro/application/pacotes";
import type { criarConsultaPacotes } from "@/modules/financeiro/application/consultas-pacotes";
import type { SimulacaoPreco } from "@/modules/financeiro/application/precos";
type Opcao = {
  id: string;
  nome: string;
  ativo?: boolean;
  documentoFinal?: string | null;
  nomeSocial?: string | null;
};
type Pagina<T> = { itens: T[]; proximo: string | null };
type Detalhe = Awaited<ReturnType<ReturnType<typeof criarGestaoPacotes>["obter"]>>;
type Historico = Awaited<ReturnType<ReturnType<typeof criarConsultaPacotes>["movimentos"]>>;
type Sessoes = Awaited<ReturnType<ReturnType<typeof criarConsultaPacotes>["sessoes"]>>;
type Ajustes = Awaited<ReturnType<ReturnType<typeof criarConsultaPacotes>["ajustes"]>>;
type AjusteOpcao = Ajustes["itens"][number];
type Aprovacao = {
  acao: "aprovar_ajuste";
  consumoId: string;
  versaoSessao: number;
  destino: "faltou" | "cancelado";
  motivo: "erro_registro" | "cancelamento_justificado";
  chavePedido: string;
};
type SessaoOpcao = Sessoes["itens"][number];
type Venda = ReturnType<typeof venderPacoteSchema.parse>;
type Movimento = {
  acao: "movimentar";
  tipo: "credito" | "cancelamento" | "reserva" | "liberacao";
  sessaoId?: string;
  pacoteId: string;
  chavePedido: string;
};
const civil = (d: string) => d.split("-").reverse().join("/");
const contarSessoes = (quantidade: number) => (
  <>
    {quantidade} <span>{quantidade === 1 ? "sessão" : "sessões"}</span>
  </>
);
const isoCivil = (d: string) => d.split("/").reverse().join("-");
const digitarData = (s: string) =>
  s
    .replace(/\D/g, "")
    .slice(0, 8)
    .replace(/^(\d{2})(\d)/, "$1/$2")
    .replace(/^(\d{2}\/\d{2})(\d)/, "$1/$2");
const tipos = {
  credito: "Crédito concedido",
  reserva: "Unidade reservada",
  consumo: "Sessão consumida",
  liberacao: "Reserva liberada",
  cancelamento: "Crédito encerrado",
  devolucao: "Unidade devolvida",
};
const estados = {
  em_aberto: "Em aberto",
  parcial: "Pagamento parcial",
  pago: "Quitado",
  vencido: "Vencido",
  cancelado: "Cobrança cancelada",
};
async function get<T>(url: string, q: Record<string, string>): Promise<T> {
  const r = await fetch(`${url}?${new URLSearchParams(q)}`, { cache: "no-store" }),
    j = await r.json();
  if (!r.ok) throw new FalhaRequisicao(j.erro ?? "Consulta indisponível.", r.status, j.codigo);
  return j;
}
const consultar = <T,>(q: Record<string, string>) => get<T>("/api/financeiro/pacotes", q);
const post = <T,>(dados: unknown) => mutacaoJson<T>("/api/financeiro/pacotes", "POST", dados);
export function PainelPacotes({ inicial }: { inicial: InicialPacotes }) {
  const router = useRouter(),
    [lista, setLista] = useState(inicial.lista),
    [servicos, setServicos] = useState<Pagina<Opcao>>(inicial.servicos),
    [profissionais, setProfissionais] = useState<Pagina<Opcao>>({ itens: [], proximo: null });
  const [termo, setTermo] = useState(""),
    [buscado, setBuscado] = useState(""),
    [pacientes, setPacientes] = useState<Pagina<Opcao>>({ itens: [], proximo: null }),
    [paciente, setPaciente] = useState<Opcao | null>(null);
  const [servico, setServico] = useState(""),
    [profissional, setProfissional] = useState(""),
    [quantidade, setQuantidade] = useState("10"),
    [inicio, setInicio] = useState(civil(inicial.hoje)),
    [validade, setValidade] = useState(""),
    [semPrazo, setSemPrazo] = useState(false),
    [vencimento, setVencimento] = useState(civil(inicial.hoje));
  const [proposta, setProposta] = useState<{
      dados: Venda;
      unitario: number;
      total: number;
    } | null>(null),
    [conferido, setConferido] = useState(false),
    [sujo, setSujo] = useState(false),
    [ocupado, setOcupado] = useState(false),
    [incerto, setIncerto] = useState(false),
    [negado, setNegado] = useState(false);
  const [erro, setErro] = useState(""),
    [aviso, setAviso] = useState(""),
    [detalhe, setDetalhe] = useState<Detalhe | null>(null),
    [historico, setHistorico] = useState<Historico>({ itens: [], proximo: null });
  const [disponiveis, setDisponiveis] = useState<Sessoes>({
      itens: [],
      proximo: null,
      motivo: null,
    }),
    [reservadas, setReservadas] = useState<Sessoes>({ itens: [], proximo: null, motivo: null }),
    [sessaoAcao, setSessaoAcao] = useState<SessaoOpcao | null>(null);
  const [ajustes, setAjustes] = useState<Ajustes>({ itens: [], proximo: null });
  const [ajusteAcao, setAjusteAcao] = useState<AjusteOpcao | null>(null);
  const [destinoAjuste, setDestinoAjuste] = useState<Aprovacao["destino"]>("faltou");
  const [motivoAjuste, setMotivoAjuste] = useState<Aprovacao["motivo"]>("erro_registro");
  const [mostrarVenda, setMostrarVenda] = useState(true);
  const [dialogo, setDialogo] = useState<
      "credito" | "cancelamento" | "sair" | "reserva" | "liberacao" | "ajuste" | null
    >(null),
    [confirmar, setConfirmar] = useState(false),
    [destino, setDestino] = useState("/acesso"),
    [movIncerto, setMovIncerto] = useState(false);
  const bloqueio = useRef(false),
    vendaPendente = useRef<Venda | null>(null),
    movPendente = useRef<Movimento | Aprovacao | null>(null),
    erroRef = useRef<HTMLParagraphElement>(null),
    erroModalRef = useRef<HTMLParagraphElement>(null),
    avisoRef = useRef<HTMLParagraphElement>(null),
    detalheRef = useRef<HTMLHeadingElement>(null),
    revisaoRef = useRef<HTMLHeadingElement>(null);
  const travado = ocupado || incerto || movIncerto || negado,
    temRascunho = sujo || incerto || movIncerto;
  useEffect(() => {
    if (erro) (dialogo ? erroModalRef : erroRef).current?.focus();
  }, [erro, dialogo]);
  useEffect(() => {
    if (aviso) avisoRef.current?.focus();
  }, [aviso]);
  useEffect(() => {
    if (detalhe && !dialogo && !erro) detalheRef.current?.focus();
  }, [detalhe, dialogo, erro]);
  useEffect(() => {
    if (proposta) revisaoRef.current?.focus();
  }, [proposta]);
  useEffect(() => {
    if (!temRascunho && !ocupado) return;
    const antes = (e: BeforeUnloadEvent) => e.preventDefault();
    const links = [...document.querySelectorAll<HTMLAnchorElement>("[data-sair-pacotes]")];
    const sair = (e: MouseEvent) => {
      if (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
      e.preventDefault();
      e.stopPropagation();
      if (bloqueio.current) return;
      const href = (e.currentTarget as HTMLAnchorElement).getAttribute("href")!;
      if (["/acesso", "/financeiro/cobrancas", "/financeiro/recebimentos"].includes(href)) {
        setDestino(href);
        setDialogo("sair");
      }
    };
    window.addEventListener("beforeunload", antes);
    links.forEach((a) => a.addEventListener("click", sair, true));
    return () => {
      window.removeEventListener("beforeunload", antes);
      links.forEach((a) => a.removeEventListener("click", sair, true));
    };
  }, [temRascunho, ocupado]);
  async function executar(fn: () => Promise<void>) {
    if (bloqueio.current || negado) return;
    bloqueio.current = true;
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
            : "Não foi possível concluir. Tente novamente.",
      );
      if (e instanceof FalhaRequisicao && [401, 403].includes(e.status)) setNegado(true);
    } finally {
      bloqueio.current = false;
      setOcupado(false);
    }
  }
  function mudou() {
    setSujo(true);
    setProposta(null);
    vendaPendente.current = null;
    setConferido(false);
  }
  async function buscar(e: FormEvent) {
    e.preventDefault();
    await executar(async () => {
      const r = await post<Pagina<Opcao>>({ acao: "buscar_pacientes", termo });
      setPacientes(r);
      setBuscado(termo);
    });
  }
  async function trocarServico(id: string) {
    mudou();
    setServico(id);
    setProfissional("");
    setProfissionais({ itens: [], proximo: null });
    if (id)
      await executar(async () => {
        setProfissionais(
          await get("/api/financeiro/precos", {
            tipo: "opcoes",
            categoria: "profissional",
            servicoId: id,
          }),
        );
      });
  }
  async function conferir(e: FormEvent) {
    e.preventDefault();
    await executar(async () => {
      if (!paciente || !servico || !profissional)
        throw new Error("Selecione paciente, serviço e profissional.");
      if (!semPrazo && !validade)
        throw new Error("Informe a validade ou escolha sem vencimento contratado.");
      const cotacao = await mutacaoJson<SimulacaoPreco>("/api/financeiro/precos", "POST", {
        acao: "simular",
        servicoId: servico,
        profissionalId: profissional,
        instante: new Date().toISOString(),
      });
      const validacao = venderPacoteSchema.safeParse({
        chavePedido: crypto.randomUUID(),
        pacienteId: paciente.id,
        servicoId: servico,
        profissionalId: profissional,
        quantidade: Number(quantidade),
        iniciaEm: isoCivil(inicio),
        validadeAte: semPrazo ? null : isoCivil(validade),
        vencimento: isoCivil(vencimento),
        regraConferidaId: cotacao.snapshot.regraPrecoId,
      });
      if (!validacao.success)
        throw new Error("Confira quantidade de 1 a 500 sessões, datas e validade do contrato.");
      const dados = validacao.data;
      const unitario = cotacao.snapshot.valorCentavos,
        valorTotal = centavosSchema.safeParse(Number(BigInt(unitario) * BigInt(dados.quantidade)));
      if (!valorTotal.success)
        throw new Error("O total excede o limite financeiro. Confira preço e quantidade.");
      const total = valorTotal.data;
      if (!unitario)
        throw new Error("O preço do pacote deve ser positivo. Confira a regra de preços.");
      vendaPendente.current = dados;
      setProposta({ dados, unitario, total });
      setConferido(false);
    });
  }
  async function detalhar(id: string) {
    const novo = await consultar<Detalhe>({ tipo: "detalhe", id });
    const movimentos = await consultar<Historico>({ tipo: "movimentos", pacoteId: id });
    const livres = await consultar<Sessoes>({
      tipo: "sessoes",
      pacoteId: id,
      categoria: "disponiveis",
    });
    const vinculadas = await consultar<Sessoes>({
      tipo: "sessoes",
      pacoteId: id,
      categoria: "reservadas",
    });
    const correcoes = inicial.podeAprovarAjuste
      ? await consultar<Ajustes>({ tipo: "ajustes", pacoteId: id })
      : { itens: [], proximo: null };
    setAjustes(correcoes);
    setDetalhe(novo);
    setHistorico(movimentos);
    setDisponiveis(livres);
    setReservadas(vinculadas);
  }
  async function atualizar(id?: string) {
    setLista(await consultar({ tipo: "lista" }));
    if (id) await detalhar(id);
  }
  async function salvar() {
    await executar(async () => {
      const dados = vendaPendente.current;
      if (!dados || movIncerto || (!conferido && !incerto)) return;
      let resultado: { id: string };
      try {
        resultado = await post({ acao: "vender", ...dados });
      } catch (e) {
        if (!(e instanceof FalhaRequisicao) || e.status >= 500) setIncerto(true);
        throw e;
      }
      setIncerto(false);
      setProposta(null);
      vendaPendente.current = null;
      setSujo(false);
      setConferido(false);
      setAviso("Venda registrada. A cobrança está disponível em Recebimentos.");
      setPaciente(null);
      setTermo("");
      setBuscado("");
      setPacientes({ itens: [], proximo: null });
      setServico("");
      setProfissional("");
      setProfissionais({ itens: [], proximo: null });
      setQuantidade("10");
      setInicio(civil(inicial.hoje));
      setVencimento(civil(inicial.hoje));
      setValidade("");
      setSemPrazo(false);
      setMostrarVenda(false);
      setDetalhe(null);
      setHistorico({ itens: [], proximo: null });
      await atualizar(resultado.id);
    });
  }
  async function selecionar(id: string) {
    await executar(async () => {
      await detalhar(id);
      if (!sujo) setMostrarVenda(false);
    });
  }
  async function confirmarMovimento() {
    await executar(async () => {
      if (!detalhe || (!confirmar && !movIncerto) || !dialogo || dialogo === "sair") return;
      if ((dialogo === "reserva" || dialogo === "liberacao") && !sessaoAcao && !movPendente.current)
        throw new Error("Selecione uma sessão antes de confirmar.");
      if (dialogo === "ajuste" && !ajusteAcao && !movPendente.current)
        throw new Error("Selecione um consumo antes de aprovar.");
      const dados =
        movPendente.current ??
        (dialogo === "ajuste"
          ? {
              acao: "aprovar_ajuste" as const,
              consumoId: ajusteAcao!.consumoId,
              versaoSessao: ajusteAcao!.versaoSessao,
              destino: destinoAjuste,
              motivo: motivoAjuste,
              chavePedido: crypto.randomUUID(),
            }
          : {
              acao: "movimentar" as const,
              tipo: dialogo,
              ...(dialogo === "reserva" || dialogo === "liberacao"
                ? { sessaoId: sessaoAcao!.id }
                : {}),
              pacoteId: detalhe.id,
              chavePedido: crypto.randomUUID(),
            });
      movPendente.current = dados;
      try {
        await post(dados);
      } catch (e) {
        if (!(e instanceof FalhaRequisicao) || e.status >= 500) setMovIncerto(true);
        throw e;
      }
      movPendente.current = null;
      setMovIncerto(false);
      setDialogo(null);
      setConfirmar(false);
      setSessaoAcao(null);
      setAjusteAcao(null);
      setAviso(
        dados.acao === "aprovar_ajuste"
          ? "Ajuste aprovado. Registre a correção correspondente na agenda para devolver a unidade. Nenhum dinheiro foi estornado."
          : dados.tipo === "credito"
            ? "Crédito concedido ao pacote quitado."
            : dados.tipo === "reserva"
              ? "Unidade reservada para a sessão selecionada."
              : dados.tipo === "liberacao"
                ? "Reserva liberada. A sessão permanece na agenda."
                : "Crédito encerrado sem uso. A cobrança e os pagamentos foram preservados.",
      );
      await atualizar(detalhe.id);
    });
  }
  const formatoSessao = new Intl.DateTimeFormat("pt-BR", {
    timeZone: inicial.fuso,
    dateStyle: "short",
    timeStyle: "short",
  });
  const formatoHora = new Intl.DateTimeFormat("pt-BR", {
    timeZone: inicial.fuso,
    timeStyle: "short",
  });
  const horarioSessao = (s: string) => formatoSessao.format(new Date(s));
  const horaSessao = (s: string) => formatoHora.format(new Date(s));
  const nomeFuso =
    new Intl.DateTimeFormat("pt-BR", { timeZone: inicial.fuso, timeZoneName: "longGeneric" })
      .formatToParts(new Date(inicial.agora))
      .find((p) => p.type === "timeZoneName")?.value ?? inicial.fuso;
  const titulosDialogo = {
    credito: "Ativar crédito do pacote?",
    cancelamento: "Encerrar crédito sem uso?",
    reserva: "Reservar unidade para a sessão?",
    liberacao: "Liberar reserva da sessão?",
    ajuste: "Aprovar correção de sessão consumida?",
    sair: "Sair deste rascunho?",
  };
  const descricoesDialogo = {
    credito: "As unidades do pacote quitado ficarão disponíveis para reserva de sessões elegíveis.",
    cancelamento:
      "O crédito será encerrado definitivamente. Este comando não cancela a cobrança nem devolve dinheiro.",
    reserva:
      "Uma unidade livre ficará reservada para esta sessão. O consumo ocorre ao registrar comparecimento na agenda.",
    liberacao:
      "A unidade voltará ao saldo livre do pacote. A sessão não será cancelada ou remarcada.",
    ajuste:
      "Esta aprovação autoriza uma correção específica na agenda. A unidade só será devolvida ao aplicar a correção. Não há estorno de dinheiro.",
    sair: "Há dados ainda não concluídos nesta tela.",
  };
  const nomeSelecionado = detalhe?.pacienteNome ?? "Paciente";
  const orientacao = mostrarVenda
    ? "A venda gera uma cobrança. Após registrar o pagamento em Recebimentos, ative o crédito para disponibilizar as unidades."
    : detalhe?.unidades.estado === "ativo"
      ? "Reservar separa uma unidade para a sessão. O consumo ocorre ao registrar comparecimento na agenda; liberar uma reserva mantém o agendamento."
      : detalhe?.unidades.estado === "encerrado"
        ? "Encerrado com ressarcimento"
        : detalhe?.unidades.estado === "cancelado"
          ? "O crédito está encerrado. O contrato, a cobrança e o histórico foram preservados."
          : detalhe?.estado === "cancelado"
            ? "A cobrança está cancelada e não permite ativação de crédito."
            : detalhe?.quitado
              ? "A venda está quitada. Ative o crédito para reservar unidades para sessões compatíveis."
              : "Registre os pagamentos em Recebimentos. O crédito só pode ser ativado após a quitação integral.";

  return (
    <div className="painel-precos painel-pacotes" aria-busy={ocupado}>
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
      {movIncerto && !dialogo && (
        <div className="orientacao-precos">
          <p role="status">
            Uma operação do pacote ainda não foi confirmada. Os dados foram mantidos; retome a mesma
            operação antes de iniciar outra.
          </p>
          <Botao
            disabled={ocupado || negado}
            onClick={() =>
              setDialogo(
                movPendente.current?.acao === "aprovar_ajuste"
                  ? "ajuste"
                  : (movPendente.current?.tipo ?? null),
              )
            }
          >
            Retomar operação não confirmada
          </Botao>
        </div>
      )}
      {negado && (
        <p>
          Seu acesso mudou ou expirou. <a href="/login">Entre novamente</a> para continuar.
        </p>
      )}
      <p className="orientacao-precos">{orientacao}</p>
      {!mostrarVenda && (
        <Botao
          disabled={ocupado || negado || movIncerto}
          onClick={() => {
            setMostrarVenda(true);
            requestAnimationFrame(() => document.getElementById("nova-venda")?.focus());
          }}
        >
          Nova venda de pacote
        </Botao>
      )}
      <div className="pacotes-grade" data-venda-fechada={!mostrarVenda}>
        <section
          className="editor-precos pacotes-venda"
          hidden={!mostrarVenda}
          aria-labelledby="nova-venda"
        >
          <h2 id="nova-venda" tabIndex={-1}>
            Nova venda de pacote
          </h2>
          <form onSubmit={buscar}>
            <label htmlFor="busca-paciente-pacote">Buscar paciente</label>
            <div className="pacotes-busca">
              <input
                id="busca-paciente-pacote"
                value={termo}
                minLength={2}
                maxLength={80}
                required
                disabled={travado || !!proposta}
                onChange={(e) => setTermo(e.target.value)}
              />
              <Botao type="submit" aparencia="secundario" disabled={travado || !!proposta}>
                Buscar
              </Botao>
            </div>
          </form>
          {buscado && (
            <div className="pacotes-resultados">
              <p>
                {pacientes.itens.length
                  ? `Resultados para “${buscado}”`
                  : `Nenhum paciente encontrado para “${buscado}”.`}
              </p>
              <ul>
                {pacientes.itens.map((p) => (
                  <li key={p.id}>
                    <Botao
                      aparencia="secundario"
                      disabled={travado || !!proposta}
                      onClick={() => {
                        mudou();
                        setPaciente(p);
                      }}
                    >
                      {p.nome}
                      {p.documentoFinal ? ` · documento final ${p.documentoFinal}` : ""}
                      {p.nomeSocial ? ` · nome social: ${p.nomeSocial}` : ""}
                      {paciente?.id === p.id ? " · selecionado" : ""}
                    </Botao>
                  </li>
                ))}
              </ul>
              {pacientes.proximo && (
                <Botao
                  disabled={travado || !!proposta}
                  aparencia="discreto"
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
          )}
          <form onSubmit={conferir}>
            <fieldset disabled={travado || !!proposta}>
              <legend>Contrato de sessões</legend>
              <p id="datas-pacote">Datas no formato dia/mês/ano.</p>
              <p className="pacotes-paciente">
                {paciente ? (
                  <>
                    Paciente: <strong>{paciente.nome}</strong>
                  </>
                ) : (
                  "Selecione um paciente nos resultados da busca."
                )}
              </p>
              <div className="pacotes-campos">
                <div>
                  <label htmlFor="servico-pacote">Serviço</label>
                  <select
                    id="servico-pacote"
                    value={servico}
                    required
                    onChange={(e) => trocarServico(e.target.value)}
                  >
                    <option value="">Selecione o serviço</option>
                    {servicos.itens
                      .filter((s) => s.ativo !== false)
                      .map((s) => (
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
                  <label htmlFor="profissional-pacote">Profissional</label>
                  <select
                    id="profissional-pacote"
                    value={profissional}
                    required
                    disabled={!servico || travado || !!proposta}
                    onChange={(e) => {
                      mudou();
                      setProfissional(e.target.value);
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
                  <label htmlFor="quantidade-pacote">Quantidade de sessões</label>
                  <input
                    id="quantidade-pacote"
                    type="number"
                    min={1}
                    max={500}
                    step={1}
                    required
                    value={quantidade}
                    onChange={(e) => {
                      mudou();
                      setQuantidade(e.target.value);
                    }}
                  />
                </div>
                <div>
                  <label htmlFor="inicio-pacote">Início da validade</label>
                  <input
                    id="inicio-pacote"
                    type="text"
                    inputMode="numeric"
                    placeholder="dd/mm/aaaa"
                    pattern="[0-9]{2}/[0-9]{2}/[0-9]{4}"
                    maxLength={10}
                    aria-describedby="datas-pacote"
                    required
                    value={inicio}
                    onChange={(e) => {
                      mudou();
                      setInicio(digitarData(e.target.value));
                    }}
                  />
                </div>
                <div>
                  <label htmlFor="validade-pacote">Válido até</label>
                  <input
                    id="validade-pacote"
                    type="text"
                    inputMode="numeric"
                    placeholder="dd/mm/aaaa"
                    pattern="[0-9]{2}/[0-9]{2}/[0-9]{4}"
                    maxLength={10}
                    aria-describedby="datas-pacote"
                    required={!semPrazo}
                    disabled={semPrazo}
                    value={validade}
                    onChange={(e) => {
                      mudou();
                      setValidade(digitarData(e.target.value));
                    }}
                  />
                  <label className="pacotes-check">
                    <input
                      type="checkbox"
                      checked={semPrazo}
                      onChange={(e) => {
                        mudou();
                        setSemPrazo(e.target.checked);
                      }}
                    />
                    Sem vencimento contratado
                  </label>
                </div>
                <div>
                  <label htmlFor="vencimento-pacote">Vencimento da cobrança</label>
                  <input
                    id="vencimento-pacote"
                    type="text"
                    inputMode="numeric"
                    placeholder="dd/mm/aaaa"
                    pattern="[0-9]{2}/[0-9]{2}/[0-9]{4}"
                    maxLength={10}
                    aria-describedby="datas-pacote"
                    required
                    value={vencimento}
                    onChange={(e) => {
                      mudou();
                      setVencimento(digitarData(e.target.value));
                    }}
                  />
                </div>
              </div>
              <Botao type="submit" disabled={!paciente}>
                Conferir venda
              </Botao>
            </fieldset>
          </form>
          {proposta && (
            <section className="pacotes-revisao" aria-labelledby="conferencia-pacote">
              <h3 id="conferencia-pacote" tabIndex={-1} ref={revisaoRef}>
                Conferência da venda
              </h3>
              <p>
                <strong>{paciente?.nome}</strong> ·{" "}
                {servicos.itens.find((s) => s.id === servico)?.nome} ·{" "}
                {profissionais.itens.find((p) => p.id === profissional)?.nome}
              </p>
              <p>
                {proposta.dados.quantidade} {proposta.dados.quantidade === 1 ? "sessão" : "sessões"}{" "}
                × {formatarCentavos(proposta.unitario)}
              </p>
              <p className="pacotes-total">{formatarCentavos(proposta.total)}</p>
              <p>
                Validade: {inicio} até {semPrazo ? "sem vencimento contratado" : validade}. Cobrança
                vence em {vencimento}. Pagador: próprio paciente.
              </p>
              {incerto && (
                <p role="status">
                  Resposta não confirmada. Os dados estão protegidos. Reenvie a mesma venda para
                  consultar ou concluir o registro sem duplicar.
                </p>
              )}
              <label className="pacotes-check">
                <input
                  type="checkbox"
                  checked={conferido}
                  disabled={travado}
                  onChange={(e) => setConferido(e.target.checked)}
                />
                Conferi paciente, quantidade, validade e valor da venda
              </label>
              <div className="pacotes-acoes">
                <Botao
                  disabled={ocupado || negado || movIncerto || (!conferido && !incerto)}
                  onClick={salvar}
                >
                  {incerto ? "Reenviar mesma venda" : ocupado ? "Registrando…" : "Registrar venda"}
                </Botao>
                <Botao
                  aparencia="secundario"
                  disabled={travado}
                  onClick={() => {
                    setProposta(null);
                    vendaPendente.current = null;
                    setConferido(false);
                  }}
                >
                  Voltar e editar
                </Botao>
              </div>
            </section>
          )}
        </section>
        <section className="editor-precos" aria-labelledby="lista-pacotes">
          <div className="pacotes-topo">
            <h2 id="lista-pacotes">Pacotes vendidos</h2>
            <Botao
              aparencia="discreto"
              disabled={ocupado || negado || movIncerto}
              onClick={() => executar(() => atualizar(detalhe?.id))}
            >
              Atualizar lista
            </Botao>
          </div>
          <p>Mais recentes primeiro. Abra um pacote para conferir o saldo.</p>
          {!lista.itens.length && (
            <p className="pacotes-vazio">
              Nenhum pacote vendido. Comece buscando o paciente para conferir uma nova venda.
            </p>
          )}
          <ul className="pacotes-lista">
            {lista.itens.map((p) => (
              <li key={p.id}>
                <button
                  type="button"
                  disabled={ocupado || negado || movIncerto}
                  aria-current={detalhe?.id === p.id ? "true" : undefined}
                  aria-label={`Consultar pacote de ${p.pacienteNome} — ${p.quantidade} ${p.quantidade === 1 ? "sessão" : "sessões"}`}
                  onClick={() => selecionar(p.id)}
                >
                  <strong>{p.pacienteNome}</strong>
                  <span>
                    {p.servicoNome} · {p.profissionalNome}
                  </span>
                  <span>
                    {p.quantidade}{" "}
                    {p.quantidade === 1 ? "sessão contratada" : "sessões contratadas"} ·{" "}
                    {p.validadeAte ? `até ${civil(p.validadeAte)}` : "sem vencimento contratado"}
                  </span>
                </button>
              </li>
            ))}
          </ul>
          {lista.proximo && (
            <Botao
              aparencia="secundario"
              disabled={ocupado || negado || movIncerto}
              onClick={() =>
                executar(async () => {
                  const r = await consultar<typeof lista>({
                    tipo: "lista",
                    depois: lista.proximo!,
                  });
                  setLista({ itens: [...lista.itens, ...r.itens], proximo: r.proximo });
                })
              }
            >
              Mais pacotes
            </Botao>
          )}
        </section>
      </div>
      {detalhe && (
        <section className="editor-precos pacotes-detalhe" aria-labelledby="saldo-pacote">
          <div className="pacotes-topo">
            <div>
              <h2 id="saldo-pacote" ref={detalheRef} tabIndex={-1}>
                Saldo de {nomeSelecionado}
              </h2>
              <p>
                {detalhe.quantidade}{" "}
                {detalhe.quantidade === 1 ? "sessão contratada" : "sessões contratadas"} · validade
                de {civil(detalhe.iniciaEm)}{" "}
                {detalhe.validadeAte
                  ? `até ${civil(detalhe.validadeAte)}`
                  : "sem vencimento contratado"}
              </p>
            </div>
            <Selo tom={detalhe.quitado ? "sucesso" : "aviso"}>{estados[detalhe.estado]}</Selo>
          </div>
          <dl className="pacotes-saldos">
            <div>
              <dt>Créditos concedidos</dt>
              <dd>{contarSessoes(detalhe.unidades.creditos)}</dd>
            </div>
            <div>
              <dt>Livres para reserva</dt>
              <dd>
                {contarSessoes(detalhe.unidades.estado === "ativo" ? detalhe.unidades.livres : 0)}
              </dd>
            </div>
            <div>
              <dt>Reservadas</dt>
              <dd>{contarSessoes(detalhe.unidades.reservadas)}</dd>
            </div>
            <div>
              <dt>Consumidas</dt>
              <dd>{contarSessoes(detalhe.unidades.consumidas)}</dd>
            </div>
            {detalhe.unidades.estado === "encerrado" && (
              <div>
                <dt>Encerradas</dt>
                <dd>{contarSessoes(detalhe.unidades.unidadesEncerradas)}</dd>
              </div>
            )}
          </dl>
          <dl className="pacotes-valores">
            <div>
              <dt>Total original da venda</dt>
              <dd>{formatarCentavos(detalhe.valorTotalCentavos)}</dd>
            </div>
            <div>
              <dt>Recebido</dt>
              <dd>{formatarCentavos(detalhe.recebidoCentavos)}</dd>
            </div>
            <div>
              <dt>Saldo a receber</dt>
              <dd>{formatarCentavos(detalhe.saldoCentavos)}</dd>
            </div>
          </dl>
          <p>
            Crédito:{" "}
            {detalhe.unidades.estado === "ativo"
              ? "ativo"
              : detalhe.unidades.estado === "encerrado"
                ? "Encerrado com ressarcimento; sem novas reservas"
                : detalhe.unidades.estado === "cancelado"
                  ? "encerrado"
                  : "aguardando ativação"}
            . Unidades livres só podem cobrir sessões elegíveis dentro da validade.
          </p>
          <div className="pacotes-acoes">
            {detalhe.quitado && detalhe.unidades.estado === "aguardando_credito" && (
              <Botao
                disabled={ocupado || negado || movIncerto}
                onClick={() => {
                  setConfirmar(false);
                  setDialogo("credito");
                }}
              >
                Ativar crédito
              </Botao>
            )}
            {detalhe.unidades.estado === "ativo" &&
              !detalhe.unidades.reservadas &&
              !detalhe.unidades.historicoConsumo && (
                <Botao
                  aparencia="secundario"
                  disabled={ocupado || negado || movIncerto}
                  onClick={() => {
                    setConfirmar(false);
                    setDialogo("cancelamento");
                  }}
                >
                  Encerrar crédito sem uso
                </Botao>
              )}
            <a data-sair-pacotes href="/financeiro/recebimentos">
              Ir para Recebimentos
            </a>
          </div>
          <section className="pacotes-sessoes" aria-labelledby="sessoes-pacote">
            <h3 id="sessoes-pacote">Cobertura de sessões</h3>
            <p>
              {detalhe.servicoNome} · {detalhe.profissionalNome} · {nomeFuso}.
            </p>
            <p>
              Escolha uma sessão já agendada para este paciente. Reservar não altera o horário nem
              cria cobrança.
            </p>
            <div className="pacotes-sessoes-grade">
              <section aria-labelledby="reservadas-pacote">
                <h4 id="reservadas-pacote">Sessões reservadas neste pacote</h4>
                {!reservadas.itens.length && <p>Nenhuma sessão reservada neste pacote.</p>}
                <ul className="pacotes-sessoes-lista">
                  {reservadas.itens.map((s) => (
                    <li key={s.id}>
                      <div>
                        <strong>{horarioSessao(s.inicio)}</strong>
                        <span>
                          {s.status === "confirmado"
                            ? "Confirmada"
                            : s.status === "agendado"
                              ? "Agendada"
                              : "Reserva vinculada"}
                          · até {horaSessao(s.fim)}
                        </span>
                      </div>
                      <Botao
                        aria-label={`Liberar reserva de ${horarioSessao(s.inicio)}`}
                        aparencia="secundario"
                        disabled={travado}
                        onClick={() => {
                          setSessaoAcao(s);
                          setConfirmar(false);
                          setDialogo("liberacao");
                        }}
                      >
                        Liberar reserva
                      </Botao>
                    </li>
                  ))}
                </ul>
                {reservadas.proximo && (
                  <Botao
                    aparencia="discreto"
                    disabled={travado}
                    onClick={() =>
                      executar(async () => {
                        const r = await consultar<Sessoes>({
                          tipo: "sessoes",
                          pacoteId: detalhe.id,
                          categoria: "reservadas",
                          depois: reservadas.proximo!,
                        });
                        setReservadas({ ...r, itens: [...reservadas.itens, ...r.itens] });
                      })
                    }
                  >
                    Mais sessões reservadas
                  </Botao>
                )}
              </section>
              <section aria-labelledby="disponiveis-pacote">
                <h4 id="disponiveis-pacote">Sessões disponíveis para reserva</h4>
                {!disponiveis.itens.length && (
                  <p>
                    {disponiveis.motivo ??
                      "Nenhuma sessão compatível sem cobertura de pacote. Confira a agenda e a validade do contrato."}
                  </p>
                )}
                <ul className="pacotes-sessoes-lista">
                  {disponiveis.itens.map((s) => (
                    <li key={s.id}>
                      <div>
                        <strong>{horarioSessao(s.inicio)}</strong>
                        <span>
                          {s.status === "confirmado" ? "Confirmada" : "Agendada"} · até{" "}
                          {horaSessao(s.fim)}
                        </span>
                      </div>
                      <Botao
                        aria-label={`Reservar unidade para ${horarioSessao(s.inicio)}`}
                        disabled={travado}
                        onClick={() => {
                          setSessaoAcao(s);
                          setConfirmar(false);
                          setDialogo("reserva");
                        }}
                      >
                        Reservar unidade
                      </Botao>
                    </li>
                  ))}
                </ul>
                {disponiveis.proximo && (
                  <Botao
                    aparencia="discreto"
                    disabled={travado}
                    onClick={() =>
                      executar(async () => {
                        const r = await consultar<Sessoes>({
                          tipo: "sessoes",
                          pacoteId: detalhe.id,
                          categoria: "disponiveis",
                          depois: disponiveis.proximo!,
                        });
                        setDisponiveis({
                          ...r,
                          itens: r.motivo ? [] : [...disponiveis.itens, ...r.itens],
                        });
                      })
                    }
                  >
                    Mais sessões disponíveis
                  </Botao>
                )}
              </section>
            </div>
          </section>
          {inicial.podeAprovarAjuste && (
            <section className="pacotes-sessoes" aria-labelledby="ajustes-pacote">
              <h3 id="ajustes-pacote">Correções de sessões consumidas</h3>
              <p>
                Aprovação administrativa por consumo. Confira o horário e o destino; depois aplique
                a correção na agenda. Valores pagos permanecem preservados.
              </p>
              {!ajustes.itens.length ? (
                <p>Nenhuma sessão consumida neste pacote.</p>
              ) : (
                <ul className="pacotes-sessoes-lista">
                  {ajustes.itens.map((a) => (
                    <li key={a.consumoId}>
                      <div>
                        <strong>
                          {horarioSessao(a.inicio)} até {horaSessao(a.fim)}
                        </strong>
                        <span>
                          {a.status === "compareceu"
                            ? "Comparecimento registrado"
                            : a.status === "faltou"
                              ? "Falta registrada"
                              : a.status === "cancelado"
                                ? "Sessão cancelada"
                                : "Registro atualizado"}{" "}
                          · versão {a.versaoSessao}
                        </span>
                      </div>
                      {a.aprovacaoId ? (
                        <p>
                          Correção já aprovada para{" "}
                          {a.destino === "faltou" ? "falta" : "cancelamento"}.{" "}
                          {a.status === "compareceu"
                            ? "Confira a versão atual e aplique na agenda; se houver divergência, a correção será recusada."
                            : "O consumo e a aprovação permanecem no histórico."}
                        </p>
                      ) : a.podeAprovar ? (
                        <Botao
                          aparencia="secundario"
                          disabled={travado}
                          aria-label={`Conferir ajuste da sessão de ${horarioSessao(a.inicio)}`}
                          onClick={() => {
                            movPendente.current = null;
                            setConfirmar(false);
                            setErro("");
                            setSessaoAcao(null);
                            setAjusteAcao(a);
                            setDestinoAjuste("faltou");
                            setMotivoAjuste("erro_registro");
                            setDialogo("ajuste");
                          }}
                        >
                          Conferir ajuste
                        </Botao>
                      ) : (
                        <p>Este consumo não está elegível para nova aprovação.</p>
                      )}
                    </li>
                  ))}
                </ul>
              )}
              {ajustes.proximo && (
                <Botao
                  aparencia="secundario"
                  disabled={travado}
                  onClick={() =>
                    executar(async () => {
                      const r = await consultar<Ajustes>({
                        tipo: "ajustes",
                        pacoteId: detalhe.id,
                        depois: ajustes.proximo!,
                      });
                      setAjustes({ itens: [...ajustes.itens, ...r.itens], proximo: r.proximo });
                    })
                  }
                >
                  Mais consumos
                </Botao>
              )}
              <Botao
                aparencia="discreto"
                disabled={travado}
                onClick={() => executar(() => detalhar(detalhe.id))}
              >
                Atualizar conferência de ajustes
              </Botao>
            </section>
          )}
          <h3>Histórico de unidades</h3>
          {!historico.itens.length ? (
            <p>Nenhuma movimentação. A quitação, sozinha, não ativa o crédito.</p>
          ) : (
            <ol className="pacotes-historico">
              {historico.itens.map((m) => (
                <li key={m.id}>
                  <strong>{tipos[m.tipo as keyof typeof tipos] ?? "Movimentação"}</strong>
                  <span>
                    {new Intl.DateTimeFormat("pt-BR", {
                      timeZone: inicial.fuso,
                      dateStyle: "short",
                      timeStyle: "short",
                    }).format(new Date(m.criadoEm))}
                  </span>
                </li>
              ))}
            </ol>
          )}
          {historico.proximo && (
            <Botao
              aparencia="secundario"
              disabled={ocupado || negado || movIncerto}
              onClick={() =>
                executar(async () => {
                  const r = await consultar<Historico>({
                    tipo: "movimentos",
                    pacoteId: detalhe.id,
                    depois: historico.proximo!,
                  });
                  setHistorico({ itens: [...historico.itens, ...r.itens], proximo: r.proximo });
                })
              }
            >
              Mais movimentos
            </Botao>
          )}
        </section>
      )}
      <Dialogo
        aberto={dialogo !== null}
        titulo={titulosDialogo[dialogo ?? "credito"]}
        descricao={descricoesDialogo[dialogo ?? "credito"]}
        aoFechar={() => {
          if (!ocupado) {
            setDialogo(null);
            if (!movIncerto) {
              movPendente.current = null;
              setSessaoAcao(null);
              setAjusteAcao(null);
            }
          }
        }}
      >
        {erro && (
          <p role="alert" className="erro-pacotes" tabIndex={-1} ref={erroModalRef}>
            {erro}
          </p>
        )}
        {dialogo === "sair" ? (
          <>
            <p>
              {incerto || movIncerto
                ? "Uma solicitação pode ter sido registrada. Consulte o histórico antes de iniciar outra venda."
                : "Você perderá os dados que ainda não registrou."}
            </p>
            <div className="pacotes-acoes">
              <Botao aparencia="secundario" onClick={() => setDialogo(null)}>
                Continuar nesta tela
              </Botao>
              <Botao aparencia="perigo" onClick={() => router.push(destino)}>
                Sair e descartar rascunho
              </Botao>
            </div>
          </>
        ) : (
          <>
            {dialogo !== "ajuste" && (
              <p>
                {nomeSelecionado} · {detalhe?.quantidade} sessões
              </p>
            )}
            {sessaoAcao && (
              <p>
                Sessão de <strong>{horarioSessao(sessaoAcao.inicio)}</strong> até{" "}
                {horaSessao(sessaoAcao.fim)} · {detalhe?.servicoNome} · {detalhe?.profissionalNome}
              </p>
            )}
            {dialogo === "ajuste" && ajusteAcao && (
              <>
                <dl className="pacotes-ajuste-contexto">
                  <div>
                    <dt>Paciente</dt>
                    <dd>{nomeSelecionado}</dd>
                  </div>
                  <div>
                    <dt>Sessão consumida</dt>
                    <dd>
                      {horarioSessao(ajusteAcao.inicio)} até {horaSessao(ajusteAcao.fim)}
                    </dd>
                  </div>
                  <div>
                    <dt>Atendimento</dt>
                    <dd>
                      {detalhe?.servicoNome} · {detalhe?.profissionalNome}
                    </dd>
                  </div>
                  <div>
                    <dt>Registro conferido</dt>
                    <dd>Compareceu · versão {ajusteAcao.versaoSessao}</dd>
                  </div>
                </dl>
                <p className="ui-descricao">Horários em {nomeFuso}.</p>
                <div className="pacotes-campos pacotes-ajuste-campos">
                  <div>
                    <label htmlFor="destino-ajuste">Destino da correção</label>
                    <select
                      id="destino-ajuste"
                      disabled={ocupado || movIncerto || negado}
                      value={destinoAjuste}
                      onChange={(e) => {
                        setDestinoAjuste(e.target.value as Aprovacao["destino"]);
                        setConfirmar(false);
                        movPendente.current = null;
                      }}
                    >
                      <option value="faltou">Faltou</option>
                      <option value="cancelado">Cancelado</option>
                    </select>
                  </div>
                  <div>
                    <label htmlFor="motivo-ajuste">Motivo da aprovação</label>
                    <select
                      id="motivo-ajuste"
                      disabled={ocupado || movIncerto || negado}
                      value={motivoAjuste}
                      onChange={(e) => {
                        setMotivoAjuste(e.target.value as Aprovacao["motivo"]);
                        setConfirmar(false);
                        movPendente.current = null;
                      }}
                    >
                      <option value="erro_registro">Erro de registro</option>
                      <option value="cancelamento_justificado">Cancelamento justificado</option>
                    </select>
                  </div>
                </div>
              </>
            )}
            {movIncerto && (
              <p role="status">
                Resposta não confirmada. Reenvie o mesmo comando para evitar duplicidade.
              </p>
            )}
            <label className="pacotes-check">
              <input
                type="checkbox"
                checked={confirmar}
                disabled={ocupado || movIncerto || negado}
                onChange={(e) => setConfirmar(e.target.checked)}
              />
              {dialogo === "ajuste"
                ? "Conferi sessão, versão e destino; autorizo somente a correção na agenda"
                : "Conferi o pacote e entendi o efeito desta operação"}
            </label>
            <Botao
              disabled={ocupado || negado || (!confirmar && !movIncerto)}
              onClick={confirmarMovimento}
            >
              {movIncerto
                ? "Reenviar mesmo comando"
                : dialogo === "ajuste"
                  ? "Confirmar aprovação"
                  : dialogo === "credito"
                    ? "Confirmar ativação"
                    : dialogo === "reserva"
                      ? "Confirmar reserva"
                      : dialogo === "liberacao"
                        ? "Confirmar liberação"
                        : "Confirmar encerramento"}
            </Botao>
          </>
        )}
      </Dialogo>
    </div>
  );
}
