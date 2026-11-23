"use client";
import { useEffect, useRef, useState, useSyncExternalStore, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { Dialogo, Botao, Selo } from "@/shared/ui/componentes";
import { mutacaoJson, FalhaRequisicao } from "@/shared/http/cliente";
import { formatarCentavos, interpretarCentavos } from "@/modules/financeiro/domain/precos";
import { calcularTotalCobranca } from "@/modules/financeiro/domain/cobrancas";
import { criarCobrancaSchema } from "@/modules/financeiro/domain/comandos-cobrancas";
import type { InicialCobrancas } from "@/modules/financeiro/infrastructure/pagina";
import type { ListaCobrancas, DetalheCobranca } from "@/modules/financeiro/application/cobrancas";
import type { SimulacaoPreco } from "@/modules/financeiro/application/precos";
import type {
  ListaSessoesCobrancas,
  ConferenciaSessaoCobranca,
} from "@/modules/financeiro/application/sessoes-cobrancas";
type SessaoCobranca = ListaSessoesCobrancas["itens"][number];
type Origem = { modo: "manual" | "sessao"; sessao: SessaoCobranca | null };
type Opcao = { id: string; nome: string; ativo?: boolean };
type Paciente = Opcao & { nomeSocial: string | null; documentoFinal: string | null };
type Pagina<T> = { itens: T[]; proximo: string | null };
type Item = {
  id: string;
  servicoId: string;
  profissionalId: string;
  instante: string;
  regraConferidaId: string;
  valorCentavos: number;
  servicoNome: string;
  profissionalNome: string;
};
type Pedido = ReturnType<typeof criarCobrancaSchema.parse>;
const assinar = () => () => {};
const estados = {
  em_aberto: "Em aberto",
  parcial: "Parcial",
  pago: "Pago",
  vencido: "Vencido",
  cancelado: "Cancelado",
};
const motivos = {
  acordo_comercial: "Acordo comercial",
  cortesia: "Cortesia",
  ajuste_contratual: "Ajuste contratual",
};
const motivosCancel = {
  erro_emissao: "Erro de emissão",
  solicitacao_paciente: "Solicitação do paciente",
  desistencia: "Desistência",
};
const vazio = () => ({ vencimento: "", desconto: "", motivo: "", responsavelId: "" });
async function get<T>(q: Record<string, string>): Promise<T> {
  const r = await fetch(`/api/financeiro/cobrancas?${new URLSearchParams(q)}`, {
      cache: "no-store",
    }),
    j = await r.json();
  if (!r.ok) throw new FalhaRequisicao(j.erro ?? "Consulta indisponível.", r.status, j.codigo);
  return j;
}
async function opcoes<T>(q: Record<string, string>): Promise<T> {
  const r = await fetch(`/api/financeiro/precos?${new URLSearchParams(q)}`, { cache: "no-store" }),
    j = await r.json();
  if (!r.ok) throw new FalhaRequisicao(j.erro ?? "Consulta indisponível.", r.status);
  return j;
}
async function consultarSessoes(
  pacienteId: string,
  depois?: string,
): Promise<ListaSessoesCobrancas> {
  const r = await fetch(
      `/api/financeiro/cobrancas/sessoes?${new URLSearchParams({ pacienteId, ...(depois ? { depois } : {}) })}`,
      { cache: "no-store" },
    ),
    j = await r.json();
  if (!r.ok)
    throw new FalhaRequisicao(
      j.erro ?? "Não foi possível consultar as sessões.",
      r.status,
      j.codigo,
    );
  return j;
}
function instanteISO(s: string) {
  const d = new Date(s);
  if (!s || !Number.isFinite(d.getTime())) throw new Error("Informe data e horário do serviço.");
  const p = (n: number) => String(n).padStart(2, "0");
  if (
    `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}` !==
    s
  )
    throw new Error("Horário inválido no fuso do dispositivo.");
  return d.toISOString();
}
export function PainelCobrancas({ inicial }: { inicial: InicialCobrancas }) {
  const router = useRouter(),
    hidratado = useSyncExternalStore(
      assinar,
      () => true,
      () => false,
    ),
    fuso = useSyncExternalStore(
      assinar,
      () => Intl.DateTimeFormat().resolvedOptions().timeZone,
      () => "",
    );
  const [lista, setLista] = useState(inicial.lista),
    [detalhe, setDetalhe] = useState<DetalheCobranca | null>(null);
  const [paciente, setPaciente] = useState<Paciente | null>(null),
    [termo, setTermo] = useState(""),
    [busca, setBusca] = useState<Pagina<Paciente> | null>(null),
    [termoBuscado, setTermoBuscado] = useState("");
  const [responsaveis, setResponsaveis] = useState<Pagina<Opcao>>({ itens: [], proximo: null }),
    [servicos, setServicos] = useState<Pagina<Opcao>>(inicial.servicos),
    [profissionais, setProfissionais] = useState<Pagina<Opcao>>({ itens: [], proximo: null });
  const [servicoId, setServicoId] = useState(""),
    [profissionalId, setProfissionalId] = useState(""),
    [instante, setInstante] = useState(""),
    [itens, setItens] = useState<Item[]>([]),
    [form, setForm] = useState(vazio);
  const [sessoes, setSessoes] = useState<ListaSessoesCobrancas | null>(null),
    [origem, setOrigem] = useState<Origem>({ modo: "manual", sessao: null }),
    [trocaOrigem, setTrocaOrigem] = useState<Origem | null>(null);
  const [ocupado, setOcupado] = useState(false),
    [sujo, setSujo] = useState(false),
    [erro, setErro] = useState(""),
    [aviso, setAviso] = useState(""),
    [revisao, setRevisao] = useState(false),
    [conferido, setConferido] = useState(false),
    [rever, setRever] = useState(false),
    [incerto, setIncerto] = useState(false),
    [negado, setNegado] = useState(false);
  const [dialogo, setDialogo] = useState<
      "descartar" | "trocar" | "sair" | "cancelar" | "origem" | null
    >(null),
    [destino, setDestino] = useState<"/acesso" | "/financeiro/precos" | "/financeiro/recebimentos">(
      "/acesso",
    ),
    [motivoCancel, setMotivoCancel] = useState(""),
    [conferirCancel, setConferirCancel] = useState(false),
    [cancelIncerto, setCancelIncerto] = useState(false);
  const usuarioEsperado = useRef(inicial.usuarioId);
  const bloqueio = useRef(false),
    chave = useRef(""),
    pendente = useRef<Pedido | null>(null),
    pedidoCancel = useRef<{ id: string; chavePedido: string; motivo: string } | null>(null),
    erroRef = useRef<HTMLParagraphElement>(null),
    avisoRef = useRef<HTMLParagraphElement>(null),
    revisaoRef = useRef<HTMLHeadingElement>(null),
    detalheRef = useRef<HTMLHeadingElement>(null);
  const congelado = ocupado || incerto || negado;
  const civil = (d: string) => d.split("-").reverse().join("/");
  const horario = (d: string) =>
    new Intl.DateTimeFormat("pt-BR", {
      timeZone: inicial.fuso,
      dateStyle: "short",
      timeStyle: "short",
    }).format(new Date(d));
  useEffect(() => {
    if (revisao) revisaoRef.current?.focus();
  }, [revisao]);
  useEffect(() => {
    if (erro) erroRef.current?.focus();
  }, [erro]);
  useEffect(() => {
    if (aviso) avisoRef.current?.focus();
  }, [aviso]);
  useEffect(() => {
    if (!sujo && !ocupado) return;
    const antes = (e: BeforeUnloadEvent) => e.preventDefault();
    const links = Array.from(document.querySelectorAll<HTMLAnchorElement>("[data-sair-cobrancas]"));
    const sair = (e: MouseEvent) => {
      if (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
      e.preventDefault();
      e.stopPropagation();
      if (bloqueio.current) return;
      const href = (e.currentTarget as HTMLAnchorElement).getAttribute("href");
      if (
        href !== "/acesso" &&
        href !== "/financeiro/precos" &&
        href !== "/financeiro/recebimentos"
      )
        return;
      setDestino(href);
      setDialogo("sair");
    };
    window.addEventListener("beforeunload", antes);
    links.forEach((l) => l.addEventListener("click", sair, true));
    return () => {
      window.removeEventListener("beforeunload", antes);
      links.forEach((l) => l.removeEventListener("click", sair, true));
    };
  }, [sujo, ocupado]);
  async function executar(a: () => Promise<void>) {
    if (bloqueio.current || negado) return;
    bloqueio.current = true;
    setOcupado(true);
    setErro("");
    setAviso("");
    try {
      await a();
    } catch (e) {
      setErro(e instanceof Error ? e.message : "Não foi possível concluir. Preserve seus dados.");
      if (e instanceof FalhaRequisicao && [401, 403].includes(e.status)) {
        setNegado(true);
        setLista({ itens: [], proximo: null });
        setDetalhe(null);
      }
    } finally {
      bloqueio.current = false;
      setOcupado(false);
    }
  }
  function mudou() {
    setSujo(true);
    setRevisao(false);
    setConferido(false);
    chave.current = "";
  }
  function limpar() {
    setOrigem({ modo: sessoes?.vinculoObrigatorio ? "sessao" : "manual", sessao: null });
    setTrocaOrigem(null);
    setForm(vazio());
    setItens([]);
    setInstante("");
    setServicoId("");
    setProfissionalId("");
    setProfissionais({ itens: [], proximo: null });
    setSujo(false);
    setRevisao(false);
    setConferido(false);
    setRever(false);
    setIncerto(false);
    pendente.current = null;
    chave.current = "";
  }
  async function atualizarLista(depois?: string) {
    const l = await get<ListaCobrancas>({ tipo: "lista", ...(depois ? { depois } : {}) });
    setLista((atual) => (depois ? { itens: [...atual.itens, ...l.itens], proximo: l.proximo } : l));
  }
  async function abrirDetalhe(id: string) {
    const d = await get<DetalheCobranca>({ tipo: "detalhe", id });
    setDetalhe(d);
    requestAnimationFrame(() => detalheRef.current?.focus());
  }
  async function buscar(e?: FormEvent, depois?: string) {
    e?.preventDefault();
    await executar(async () => {
      const t = depois ? termoBuscado : termo.trim();
      if (t.length < 2) throw new Error("Digite pelo menos duas letras do nome.");
      const p = await mutacaoJson<Pagina<Paciente>>("/api/financeiro/cobrancas", "POST", {
        acao: "buscar_pacientes",
        termo: t,
        ...(depois ? { depois } : {}),
      });
      setBusca((atual) =>
        depois && atual ? { itens: [...atual.itens, ...p.itens], proximo: p.proximo } : p,
      );
      setTermoBuscado(t);
    });
  }
  async function escolher(p: Paciente) {
    await executar(async () => {
      const [r, consultas] = await Promise.all([
        get<Pagina<Opcao>>({ tipo: "responsaveis", pacienteId: p.id }),
        consultarSessoes(p.id),
      ]);
      setSessoes(consultas);
      setOrigem({ modo: consultas.vinculoObrigatorio ? "sessao" : "manual", sessao: null });
      setPaciente(p);
      setResponsaveis(r);
      setBusca(null);
      setTermo("");
      setSujo(true);
    });
  }
  function aplicarOrigem(proxima: Origem) {
    setOrigem(proxima);
    setItens([]);
    setServicoId("");
    setProfissionalId("");
    setInstante("");
    setProfissionais({ itens: [], proximo: null });
    setRever(false);
    pendente.current = null;
    mudou();
  }
  function solicitarOrigem(proxima: Origem) {
    if (proxima.modo === origem.modo && proxima.sessao?.id === origem.sessao?.id) return;
    if (origem.sessao || itens.length || revisao) {
      setTrocaOrigem(proxima);
      setDialogo("origem");
    } else aplicarOrigem(proxima);
  }
  async function atualizarSessoes(depois?: string) {
    await executar(async () => {
      if (!paciente) return;
      const r = await consultarSessoes(paciente.id, depois);
      setSessoes((a) => (depois && a ? { ...r, itens: [...a.itens, ...r.itens] } : r));
      if (r.vinculoObrigatorio && origem.modo === "manual") {
        solicitarOrigem({ modo: "sessao", sessao: null });
        setAviso("A clínica exige vínculo com sessão. Selecione uma sessão e confira novamente.");
      }
    });
  }
  async function mais(tipo: "servico" | "profissional" | "responsavel") {
    await executar(async () => {
      if (tipo === "responsavel") {
        if (!responsaveis.proximo || !paciente) return;
        const r = await get<Pagina<Opcao>>({
          tipo: "responsaveis",
          pacienteId: paciente.id,
          depois: responsaveis.proximo,
        });
        setResponsaveis((a) => ({ itens: [...a.itens, ...r.itens], proximo: r.proximo }));
      } else if (tipo === "servico") {
        if (!servicos.proximo) return;
        const s = await opcoes<typeof servicos>({
          tipo: "opcoes",
          categoria: "servico",
          depois: servicos.proximo,
        });
        setServicos((a) => ({ ...s, itens: [...a.itens, ...s.itens] }));
      } else {
        if (!profissionais.proximo) return;
        const p = await opcoes<Pagina<Opcao>>({
          tipo: "opcoes",
          categoria: "profissional",
          servicoId,
          depois: profissionais.proximo,
        });
        setProfissionais((a) => ({ itens: [...a.itens, ...p.itens], proximo: p.proximo }));
      }
    });
  }
  async function selecionarServico(id: string) {
    await executar(async () => {
      setServicoId(id);
      setProfissionalId("");
      setProfissionais({ itens: [], proximo: null });
      mudou();
      if (id)
        setProfissionais(
          await opcoes({ tipo: "opcoes", categoria: "profissional", servicoId: id }),
        );
    });
  }
  async function simular(i: { servicoId: string; profissionalId: string; instante: string }) {
    return mutacaoJson<SimulacaoPreco>("/api/financeiro/precos", "POST", { acao: "simular", ...i });
  }
  async function adicionar() {
    await executar(async () => {
      if (!servicoId || !profissionalId) throw new Error("Selecione serviço e profissional.");
      if (itens.length >= 20) throw new Error("Uma cobrança admite até vinte itens.");
      const iso = instanteISO(instante);
      if (
        itens.some(
          (i) =>
            i.servicoId === servicoId && i.profissionalId === profissionalId && i.instante === iso,
        )
      )
        throw new Error("Esse item já foi adicionado.");
      const s = await simular({ servicoId, profissionalId, instante: iso });
      setItens((a) => [
        ...a,
        {
          id: crypto.randomUUID(),
          servicoId,
          profissionalId,
          instante: iso,
          regraConferidaId: s.snapshot.regraPrecoId,
          valorCentavos: s.snapshot.valorCentavos,
          servicoNome: servicos.itens.find((v) => v.id === servicoId)!.nome,
          profissionalNome: profissionais.itens.find((v) => v.id === profissionalId)!.nome,
        },
      ]);
      mudou();
    });
  }
  function totais(listaItens: Item[] = itens) {
    if (!paciente) throw new Error("Selecione um paciente.");
    return calcularTotalCobranca({
      pacienteId: paciente.id,
      pagador: form.responsavelId
        ? { tipo: "responsavel", responsavelId: form.responsavelId }
        : { tipo: "paciente", pacienteId: paciente.id },
      vencimento: form.vencimento,
      itens: listaItens.map((i) => ({ snapshotPrecoId: i.id, valorCentavos: i.valorCentavos })),
      descontoCentavos: form.desconto ? interpretarCentavos(form.desconto) : 0,
    });
  }
  function montar(listaItens: Item[] = itens) {
    if (sessoes?.vinculoObrigatorio && origem.modo !== "sessao")
      throw new Error("Selecione uma sessão para esta cobrança.");
    if (origem.modo === "sessao" && !origem.sessao)
      throw new Error("Selecione uma sessão concluída.");
    totais(listaItens);
    const desconto = form.desconto ? interpretarCentavos(form.desconto) : 0;
    chave.current ||= crypto.randomUUID();
    return criarCobrancaSchema.parse({
      ...(origem.modo === "sessao" && origem.sessao
        ? {
            vinculoSessao: {
              eventoId: origem.sessao.eventoId,
              versaoSessao: origem.sessao.versao,
              confirmarVinculo: true,
            },
          }
        : {}),
      chavePedido: chave.current,
      pacienteId: paciente!.id,
      pagador: form.responsavelId
        ? { tipo: "responsavel", responsavelId: form.responsavelId }
        : { tipo: "paciente", pacienteId: paciente!.id },
      vencimento: form.vencimento,
      desconto: desconto > 0 ? { valorCentavos: desconto, motivo: form.motivo } : null,
      itens: listaItens.map(({ servicoId, profissionalId, instante, regraConferidaId }) => ({
        servicoId,
        profissionalId,
        instante,
        regraConferidaId,
      })),
    });
  }
  async function conferir(e: FormEvent) {
    e.preventDefault();
    setRevisao(false);
    setConferido(false);
    await executar(async () => {
      let novos = itens;
      if (origem.modo === "sessao") {
        const sessao = origem.sessao;
        if (!sessao || !paciente) throw new Error("Selecione uma sessão concluída.");
        const c = await mutacaoJson<ConferenciaSessaoCobranca>(
          "/api/financeiro/cobrancas/sessoes",
          "POST",
          {
            eventoId: sessao.eventoId,
            usuarioEsperadoId: usuarioEsperado.current,
            pagador: form.responsavelId
              ? { tipo: "responsavel", responsavelId: form.responsavelId }
              : { tipo: "paciente" },
            vencimento: form.vencimento,
          },
        );
        if (
          c.sessao.id !== sessao.id ||
          c.sessao.pacienteId !== paciente.id ||
          c.sessao.versao !== sessao.versao
        )
          throw new Error("A sessão mudou. Atualize as sessões e selecione novamente.");
        novos = [
          {
            id: sessao.id,
            servicoId: c.sessao.servicoId,
            profissionalId: c.sessao.profissionalId,
            instante: c.sessao.inicio,
            regraConferidaId: c.preco.regraPrecoId,
            valorCentavos: c.preco.valorCentavos,
            servicoNome: sessao.servicoNome,
            profissionalNome: sessao.profissionalNome,
          },
        ];
      }
      try {
        montar(novos);
      } catch {
        throw new Error(
          "Confira paciente, vencimento, sessão ou itens e desconto. Desconto positivo exige motivo e não pode exceder o total.",
        );
      }
      setItens(novos);
      setRever(false);
      setRevisao(true);
      setConferido(false);
    });
  }
  async function concluido(id: string, texto: string) {
    limpar();
    setAviso(texto);
    try {
      await atualizarLista();
      if (paciente) setSessoes(await consultarSessoes(paciente.id));
      await abrirDetalhe(id);
    } catch {
      setAviso(
        `${texto} A atualização da consulta falhou; use Atualizar lista ou Atualizar sessões para conferir o resultado.`,
      );
    }
  }
  async function emitir() {
    await executar(async () => {
      if (!incerto && !conferido) return;
      const d = pendente.current ?? montar();
      pendente.current = d;
      try {
        const c = await mutacaoJson<{ id: string }>("/api/financeiro/cobrancas", "POST", {
          acao: "criar",
          usuarioEsperadoId: usuarioEsperado.current,
          ...d,
        });
        await concluido(c.id, "Cobrança emitida. Nenhum pagamento foi registrado.");
      } catch (e) {
        if (!(e instanceof FalhaRequisicao) || e.status >= 500) {
          setIncerto(true);
          setErro(
            "A resposta da emissão não foi confirmada. Seus dados foram preservados; reenvie a mesma solicitação para consultar ou concluir sem duplicar.",
          );
          return;
        }
        pendente.current = null;
        if (origem.modo === "sessao") {
          setRevisao(false);
          setConferido(false);
        }
        if (e instanceof FalhaRequisicao && e.codigo === "PRECO_ALTERADO") {
          // Reenvio idêntico seria reconhecido antes do preço caso já estivesse emitido.
          // Esta recusa permite nova conferência; uma resposta incerta continua congelada.
          setIncerto(false);
          chave.current = "";
          setRever(true);
          setRevisao(false);
          setConferido(false);
        }
        throw e;
      }
    });
  }
  async function reverPrecos() {
    await executar(async () => {
      const novos: Item[] = [];
      for (const i of itens) {
        const s = await simular({
          servicoId: i.servicoId,
          profissionalId: i.profissionalId,
          instante: i.instante,
        });
        novos.push({
          ...i,
          regraConferidaId: s.snapshot.regraPrecoId,
          valorCentavos: s.snapshot.valorCentavos,
        });
      }
      setItens(novos);
      setRever(false);
      mudou();
      setAviso("Preços atualizados. Confira novamente o total antes de emitir.");
    });
  }
  async function cancelar() {
    await executar(async () => {
      if (!detalhe || !conferirCancel) return;
      pedidoCancel.current ??= {
        id: detalhe.id,
        chavePedido: crypto.randomUUID(),
        motivo: motivoCancel,
      };
      try {
        await mutacaoJson("/api/financeiro/cobrancas", "POST", {
          acao: "cancelar",
          usuarioEsperadoId: usuarioEsperado.current,
          ...pedidoCancel.current,
        });
        setDialogo(null);
        setCancelIncerto(false);
        pedidoCancel.current = null;
        setAviso("Cobrança cancelada; histórico preservado.");
        try {
          await atualizarLista();
          await abrirDetalhe(detalhe.id);
        } catch {
          setAviso("Cancelamento confirmado. Atualize a lista para conferir o resultado.");
        }
      } catch (e) {
        if (!(e instanceof FalhaRequisicao) || e.status >= 500) {
          setCancelIncerto(true);
          setErro(
            "Resposta de cancelamento não confirmada. Reenvie a mesma solicitação sem alterar o motivo.",
          );
          return;
        }
        pedidoCancel.current = null;
        throw e;
      }
    });
  }
  let total: ReturnType<typeof totais> | null = null;
  try {
    total = totais();
  } catch {}
  return (
    <div className="painel-precos painel-cobrancas" aria-busy={ocupado}>
      {erro && dialogo !== "cancelar" && (
        <p className="erro-prontuario" role="alert" tabIndex={-1} ref={erroRef}>
          {erro}
        </p>
      )}
      {aviso && (
        <p className="sucesso-prontuario" role="status" tabIndex={-1} ref={avisoRef}>
          {aviso}
        </p>
      )}
      {ocupado && (
        <p role="status" className="ajuda-cobranca">
          Consultando ou enviando dados. Aguarde…
        </p>
      )}
      <div className="grade-cobrancas">
        <section aria-labelledby="nova-cobranca">
          <h2 id="nova-cobranca">Emitir cobrança</h2>
          {!paciente ? (
            <>
              <form onSubmit={(e) => void buscar(e)}>
                <label htmlFor="busca-cobranca">Nome do paciente</label>
                <input
                  id="busca-cobranca"
                  type="search"
                  value={termo}
                  onChange={(e) => setTermo(e.target.value)}
                  maxLength={80}
                  disabled={!hidratado || congelado}
                />
                <Botao type="submit" disabled={!hidratado || congelado || termo.trim().length < 2}>
                  Buscar pacientes
                </Botao>
              </form>
              {busca && (
                <div aria-live="polite">
                  <p>
                    {busca.itens.length
                      ? "Selecione o titular da cobrança."
                      : "Nenhum paciente ativo encontrado."}
                  </p>
                  <ul className="opcoes-cobranca">
                    {busca.itens.map((p) => (
                      <li key={p.id}>
                        <span>
                          {p.nome}
                          {p.nomeSocial ? ` · Nome social: ${p.nomeSocial}` : ""}
                          {p.documentoFinal ? ` · CPF final ${p.documentoFinal}` : ""}
                        </span>
                        <Botao
                          aparencia="secundario"
                          disabled={congelado}
                          onClick={() => void escolher(p)}
                        >
                          Selecionar {p.nome}
                        </Botao>
                      </li>
                    ))}
                  </ul>
                  {busca.proximo && (
                    <Botao
                      disabled={congelado}
                      onClick={() => void buscar(undefined, busca.proximo!)}
                    >
                      Mais pacientes
                    </Botao>
                  )}
                </div>
              )}
            </>
          ) : (
            <>
              <div className="titular-cobranca">
                <p>
                  <strong>Paciente:</strong> {paciente.nome}
                </p>
                <Botao
                  aparencia="discreto"
                  disabled={congelado}
                  onClick={() => setDialogo("trocar")}
                >
                  Trocar paciente
                </Botao>
              </div>
              <form onSubmit={(e) => void conferir(e)}>
                <fieldset disabled={congelado}>
                  <legend className="somente-leitor">Dados da cobrança</legend>
                  <section className="origem-cobranca" aria-labelledby="origem-cobranca-titulo">
                    <h3 id="origem-cobranca-titulo">Origem da cobrança</h3>
                    <label htmlFor="origem-cobranca">Como deseja cobrar?</label>
                    <select
                      id="origem-cobranca"
                      value={origem.modo}
                      onChange={(e) =>
                        solicitarOrigem({ modo: e.target.value as Origem["modo"], sessao: null })
                      }
                    >
                      <option value="manual" disabled={sessoes?.vinculoObrigatorio}>
                        Lançamento manual de serviços
                      </option>
                      <option value="sessao">Sessão concluída</option>
                    </select>
                    {sessoes?.vinculoObrigatorio && (
                      <p className="ajuda-cobranca">
                        Esta clínica exige uma sessão identificada para emitir a cobrança.
                      </p>
                    )}
                    {origem.modo === "sessao" && (
                      <>
                        <label htmlFor="sessao-cobranca">Sessão concluída</label>
                        <select
                          id="sessao-cobranca"
                          value={origem.sessao?.id ?? ""}
                          aria-describedby="ajuda-sessao-cobranca"
                          onChange={(e) =>
                            solicitarOrigem({
                              modo: "sessao",
                              sessao: sessoes?.itens.find((s) => s.id === e.target.value) ?? null,
                            })
                          }
                        >
                          <option value="">Selecione uma sessão</option>
                          {origem.sessao &&
                            !sessoes?.itens.some((s) => s.id === origem.sessao!.id) && (
                              <option value={origem.sessao.id}>
                                {horario(origem.sessao.inicio)} · Seleção anterior; confira
                                novamente
                              </option>
                            )}
                          {sessoes?.itens.map((s) => (
                            <option key={s.id} value={s.id}>
                              {horario(s.inicio)} · {s.servicoNome} · {s.profissionalNome}
                            </option>
                          ))}
                        </select>
                        <p id="ajuda-sessao-cobranca" className="ajuda-cobranca">
                          Horários em {inicial.fuso}. Somente sessões sem cobertura ou cobrança
                          pendente de conciliação são oferecidas. A conferência verifica novamente a
                          disponibilidade e o preço.
                        </p>
                        {!sessoes?.itens.length && (
                          <p role="status">
                            Nenhuma sessão disponível nesta consulta. Pode haver cobertura existente
                            ou cobranças a conciliar.
                          </p>
                        )}
                        <div className="acoes-precos">
                          <Botao aparencia="secundario" onClick={() => void atualizarSessoes()}>
                            Atualizar sessões
                          </Botao>
                          {sessoes?.proximo && (
                            <Botao
                              aparencia="discreto"
                              onClick={() => void atualizarSessoes(sessoes.proximo!)}
                            >
                              Mais sessões
                            </Botao>
                          )}
                        </div>
                        {origem.sessao && (
                          <div className="sessao-escolhida-cobranca">
                            <strong>{origem.sessao.servicoNome}</strong>
                            <p>{origem.sessao.profissionalNome}</p>
                            <p>
                              {horario(origem.sessao.inicio)} —{" "}
                              {new Intl.DateTimeFormat("pt-BR", {
                                timeZone: inicial.fuso,
                                timeStyle: "short",
                              }).format(new Date(origem.sessao.fim))}
                            </p>
                            <p className="ajuda-cobranca">
                              Uma sessão por cobrança. Serviço, profissional e horário ficam
                              vinculados a esta seleção.
                            </p>
                          </div>
                        )}
                      </>
                    )}
                  </section>
                  <label htmlFor="pagador-cobranca">Pagador</label>
                  <select
                    id="pagador-cobranca"
                    value={form.responsavelId}
                    onChange={(e) => {
                      setForm((f) => ({ ...f, responsavelId: e.target.value }));
                      mudou();
                    }}
                  >
                    <option value="">Próprio paciente</option>
                    {responsaveis.itens.map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.nome}
                      </option>
                    ))}
                  </select>
                  {responsaveis.proximo && (
                    <Botao aparencia="discreto" onClick={() => void mais("responsavel")}>
                      Mais responsáveis
                    </Botao>
                  )}
                  <p className="ajuda-cobranca">
                    Somente responsáveis ativos com verificação e validade vigentes. O titular
                    clínico permanece o paciente.
                  </p>
                  <label htmlFor="vencimento-cobranca">Vencimento</label>
                  <input
                    id="vencimento-cobranca"
                    type="date"
                    aria-describedby="vencimento-formatado"
                    value={form.vencimento}
                    onChange={(e) => {
                      setForm((f) => ({ ...f, vencimento: e.target.value }));
                      mudou();
                    }}
                  />
                  <p id="vencimento-formatado" className="ajuda-cobranca">
                    {form.vencimento
                      ? `Vencimento em dia/mês/ano: ${civil(form.vencimento)}.`
                      : "Confira o vencimento em dia/mês/ano antes de emitir."}
                  </p>
                  {origem.modo === "manual" && (
                    <>
                      <h3>Itens de serviço</h3>
                      <label htmlFor="servico-cobranca">Serviço</label>
                      <select
                        id="servico-cobranca"
                        value={servicoId}
                        onChange={(e) => void selecionarServico(e.target.value)}
                      >
                        <option value="">Selecione um serviço</option>
                        {servicos.itens
                          .filter((s) => s.ativo)
                          .map((s) => (
                            <option key={s.id} value={s.id}>
                              {s.nome}
                            </option>
                          ))}
                      </select>
                      {servicos.proximo && (
                        <Botao aparencia="discreto" onClick={() => void mais("servico")}>
                          Mais serviços
                        </Botao>
                      )}
                      <label htmlFor="profissional-cobranca">Profissional</label>
                      <select
                        id="profissional-cobranca"
                        value={profissionalId}
                        onChange={(e) => {
                          setProfissionalId(e.target.value);
                          mudou();
                        }}
                      >
                        <option value="">Selecione um profissional</option>
                        {profissionais.itens.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.nome}
                          </option>
                        ))}
                      </select>
                      {profissionais.proximo && (
                        <Botao aparencia="discreto" onClick={() => void mais("profissional")}>
                          Mais profissionais
                        </Botao>
                      )}
                      <label htmlFor="instante-cobranca">Data e horário do serviço</label>
                      <input
                        id="instante-cobranca"
                        type="datetime-local"
                        value={instante}
                        onChange={(e) => {
                          setInstante(e.target.value);
                          mudou();
                        }}
                        aria-describedby="fuso-cobranca"
                      />
                      <p id="fuso-cobranca" className="ajuda-cobranca">
                        Digite no fuso {fuso || "do dispositivo"}. A conferência exibe horários em{" "}
                        {inicial.fuso}.
                      </p>
                      <Botao
                        aparencia="secundario"
                        onClick={() => void adicionar()}
                        disabled={!servicoId || !profissionalId || !instante || itens.length >= 20}
                      >
                        Adicionar item com preço vigente
                      </Botao>
                      <ol className="itens-cobranca">
                        {itens.map((i) => (
                          <li key={i.id}>
                            <strong>{i.servicoNome}</strong>
                            <span>
                              {i.profissionalNome} · {horario(i.instante)}
                            </span>
                            <span>{formatarCentavos(i.valorCentavos)}</span>
                            <Botao
                              aparencia="discreto"
                              onClick={() => {
                                setItens((a) => a.filter((v) => v.id !== i.id));
                                mudou();
                              }}
                            >
                              Remover item de {i.servicoNome} em {horario(i.instante)}
                            </Botao>
                          </li>
                        ))}
                      </ol>
                    </>
                  )}
                  <label htmlFor="desconto-cobranca">Desconto (R$, opcional)</label>
                  <input
                    id="desconto-cobranca"
                    inputMode="decimal"
                    value={form.desconto}
                    maxLength={20}
                    onChange={(e) => {
                      setForm((f) => ({ ...f, desconto: e.target.value }));
                      mudou();
                    }}
                    aria-describedby="desconto-ajuda"
                  />
                  <p id="desconto-ajuda" className="ajuda-cobranca">
                    Informe o valor em reais, como 10,00. Desconto positivo exige motivo.
                  </p>
                  <label htmlFor="motivo-desconto">Motivo do desconto</label>
                  <select
                    id="motivo-desconto"
                    value={form.motivo}
                    onChange={(e) => {
                      setForm((f) => ({ ...f, motivo: e.target.value }));
                      mudou();
                    }}
                  >
                    <option value="">Selecione se houver desconto</option>
                    {Object.entries(motivos).map(([v, t]) => (
                      <option key={v} value={v}>
                        {t}
                      </option>
                    ))}
                  </select>
                  <div className="acoes-precos">
                    <Botao
                      type="submit"
                      disabled={
                        (origem.modo === "sessao" ? !origem.sessao : !itens.length) ||
                        (rever && origem.modo === "manual")
                      }
                    >
                      Conferir cobrança
                    </Botao>
                    <Botao aparencia="secundario" onClick={() => setDialogo("descartar")}>
                      Descartar rascunho
                    </Botao>
                  </div>
                </fieldset>
              </form>
              {rever && origem.modo === "manual" && (
                <Botao disabled={congelado} onClick={() => void reverPrecos()}>
                  Atualizar preços dos itens
                </Botao>
              )}
              {revisao && total && (
                <section className="revisao-cobranca" aria-labelledby="revisao-cobranca">
                  <h3 id="revisao-cobranca" tabIndex={-1} ref={revisaoRef}>
                    Conferência da cobrança
                  </h3>
                  <p>
                    <strong>Paciente:</strong> {paciente.nome}
                  </p>
                  {origem.sessao && (
                    <p>
                      <strong>Sessão:</strong> {origem.sessao.servicoNome} ·{" "}
                      {origem.sessao.profissionalNome} · {horario(origem.sessao.inicio)}. A cobrança
                      será vinculada a esta sessão.
                    </p>
                  )}
                  <p>
                    <strong>Pagador:</strong>{" "}
                    {responsaveis.itens.find((r) => r.id === form.responsavelId)?.nome ??
                      paciente.nome}
                  </p>
                  <p>
                    <strong>Vencimento:</strong> {civil(form.vencimento)}
                  </p>
                  <dl className="valores-cobranca">
                    <div>
                      <dt>Bruto</dt>
                      <dd>{formatarCentavos(total.brutoCentavos)}</dd>
                    </div>
                    <div>
                      <dt>Desconto</dt>
                      <dd>{formatarCentavos(total.descontoCentavos)}</dd>
                    </div>
                    <div>
                      <dt>Total a cobrar</dt>
                      <dd>{formatarCentavos(total.liquidoCentavos)}</dd>
                    </div>
                  </dl>
                  <label className="conferencia-precos">
                    <input
                      type="checkbox"
                      checked={conferido}
                      disabled={congelado}
                      onChange={(e) => setConferido(e.target.checked)}
                    />
                    {origem.modo === "sessao"
                      ? "Conferi sessão, paciente, pagador e valor final."
                      : "Conferi paciente, pagador, itens e valor final."}
                  </label>
                  <Botao disabled={congelado || !conferido} onClick={() => void emitir()}>
                    Emitir cobrança
                  </Botao>
                </section>
              )}
              {incerto && (
                <Botao disabled={ocupado || negado} onClick={() => void emitir()}>
                  Reenviar a mesma solicitação
                </Botao>
              )}
            </>
          )}
        </section>
        <section aria-labelledby="lista-cobrancas">
          <div className="titulo-precos">
            <h2 id="lista-cobrancas" tabIndex={-1}>
              Contas a receber
            </h2>
            <Botao
              aparencia="secundario"
              disabled={ocupado || negado}
              onClick={() => void executar(() => atualizarLista())}
            >
              Atualizar lista
            </Botao>
          </div>
          <p className="ajuda-cobranca">
            Saldo considera recebimentos alocados e estornos. Atualize a consulta para acompanhar
            movimentações.
          </p>
          {!lista.itens.length && <p>Nenhuma cobrança encontrada.</p>}
          <ul className="lista-cobrancas">
            {lista.itens.map((c) => (
              <li key={c.id}>
                <div className="titulo-precos">
                  <h3>{c.pacienteNome}</h3>
                  <Selo
                    tom={
                      c.estado === "vencido" ? "perigo" : c.estado === "pago" ? "sucesso" : "neutro"
                    }
                  >
                    {estados[c.estado]}
                  </Selo>
                </div>
                <p>Vencimento: {civil(c.vencimento)}</p>
                <dl className="valores-cobranca">
                  <div>
                    <dt>Líquido</dt>
                    <dd>{formatarCentavos(c.liquidoCentavos)}</dd>
                  </div>
                  <div>
                    <dt>Recebido</dt>
                    <dd>{formatarCentavos(c.recebidoCentavos)}</dd>
                  </div>
                  <div>
                    <dt>Saldo</dt>
                    <dd>{formatarCentavos(c.saldoCentavos)}</dd>
                  </div>
                </dl>
                {c.recebimentoParcial && c.emAtraso && <p>Recebimento parcial; saldo vencido.</p>}
                <p className="ajuda-cobranca">
                  Consulta de {civil(c.dataReferencia)} · Pagador: {c.pagadorNome}
                </p>
                <Botao
                  aparencia="secundario"
                  disabled={ocupado || negado}
                  onClick={() => void executar(() => abrirDetalhe(c.id))}
                >
                  Ver detalhes de {c.pacienteNome}
                </Botao>
              </li>
            ))}
          </ul>
          {lista.proximo && (
            <Botao
              disabled={ocupado || negado}
              onClick={() => void executar(() => atualizarLista(lista.proximo!))}
            >
              Mais cobranças
            </Botao>
          )}
        </section>
      </div>
      {detalhe && (
        <section className="detalhe-cobranca" aria-labelledby="detalhe-cobranca">
          <div className="titulo-precos">
            <h2 id="detalhe-cobranca" tabIndex={-1} ref={detalheRef}>
              Detalhe da cobrança
            </h2>
            <Botao
              aparencia="discreto"
              disabled={ocupado}
              onClick={() => {
                setDetalhe(null);
                document.getElementById("lista-cobrancas")?.focus();
              }}
            >
              Fechar detalhe
            </Botao>
          </div>
          <p>
            <strong>Paciente:</strong> {detalhe.pacienteNome} · <strong>Pagador:</strong>{" "}
            {detalhe.pagadorNome}
          </p>
          <p>
            Vencimento: {civil(detalhe.vencimento)} · {estados[detalhe.estado]}
          </p>
          <dl className="valores-cobranca">
            {(
              [
                ["Bruto", detalhe.brutoCentavos],
                ["Desconto", detalhe.descontoCentavos],
                ["Líquido", detalhe.liquidoCentavos],
                ["Recebido", detalhe.recebidoCentavos],
                ["Saldo", detalhe.saldoCentavos],
              ] as const
            ).map(([rotulo, valor]) => (
              <div key={rotulo}>
                <dt>{rotulo}</dt>
                <dd>{formatarCentavos(valor)}</dd>
              </div>
            ))}
          </dl>
          {detalhe.motivoDesconto && (
            <p>Motivo do desconto: {motivos[detalhe.motivoDesconto as keyof typeof motivos]}</p>
          )}
          <ol className="itens-cobranca">
            {detalhe.itens.map((i) => (
              <li key={i.id}>
                <strong>{i.servicoNome}</strong>
                <span>
                  {i.profissionalNome} ·{" "}
                  {i.competencia
                    ? `Mensalidade ${i.competencia.slice(5, 7)}/${i.competencia.slice(0, 4)}`
                    : i.instante
                      ? horario(i.instante)
                      : "Origem indisponível"}{" "}
                  · {formatarCentavos(i.valorCentavos)}
                </span>
              </li>
            ))}
          </ol>
          {detalhe.estado !== "cancelado" && detalhe.recebidoCentavos === 0 && (
            <Botao
              aparencia="perigo"
              disabled={ocupado || negado}
              onClick={() => {
                setMotivoCancel("");
                setConferirCancel(false);
                setCancelIncerto(false);
                pedidoCancel.current = null;
                setDialogo("cancelar");
              }}
            >
              Cancelar cobrança
            </Botao>
          )}
          {detalhe.recebidoCentavos > 0 && (
            <p>Estorne os recebimentos ativos antes de cancelar esta cobrança.</p>
          )}
        </section>
      )}
      <Dialogo
        descricao={
          dialogo === "cancelar"
            ? "O cancelamento mantém o histórico da cobrança e exige ausência de recebimentos ativos."
            : dialogo === "origem"
              ? "A troca remove os itens e a conferência anteriores. Paciente, pagador, vencimento e desconto serão mantidos."
              : "Os campos que ainda não foram emitidos serão descartados."
        }
        aberto={dialogo !== null}
        titulo={
          dialogo === "cancelar"
            ? "Cancelar cobrança?"
            : dialogo === "origem"
              ? "Trocar origem da cobrança?"
              : "Descartar rascunho de cobrança?"
        }
        aoFechar={() => {
          if (!bloqueio.current) setDialogo(null);
        }}
      >
        {dialogo === "cancelar" ? (
          <>
            {erro && (
              <p role="alert" ref={erroRef} tabIndex={-1} className="erro-prontuario">
                {erro}
              </p>
            )}
            <p>
              Confira o titular e o valor: {detalhe?.pacienteNome} ·{" "}
              {detalhe && formatarCentavos(detalhe.liquidoCentavos)}. O histórico emitido será
              preservado.
            </p>
            <label htmlFor="motivo-cancelamento">Motivo do cancelamento</label>
            <select
              id="motivo-cancelamento"
              value={motivoCancel}
              disabled={ocupado || cancelIncerto}
              onChange={(e) => {
                setMotivoCancel(e.target.value);
                pedidoCancel.current = null;
              }}
            >
              <option value="">Selecione um motivo</option>
              {Object.entries(motivosCancel).map(([v, t]) => (
                <option key={v} value={v}>
                  {t}
                </option>
              ))}
            </select>
            <label className="conferencia-precos">
              <input
                type="checkbox"
                checked={conferirCancel}
                disabled={ocupado || cancelIncerto}
                onChange={(e) => setConferirCancel(e.target.checked)}
              />
              Conferi a cobrança e entendo que o cancelamento preserva seu histórico.
            </label>
            <Botao
              aparencia="perigo"
              disabled={ocupado || !motivoCancel || !conferirCancel}
              onClick={() => void cancelar()}
            >
              {cancelIncerto ? "Reenviar mesmo cancelamento" : "Confirmar cancelamento"}
            </Botao>
            <Botao aparencia="secundario" disabled={ocupado} onClick={() => setDialogo(null)}>
              Voltar sem cancelar
            </Botao>
          </>
        ) : dialogo === "origem" ? (
          <>
            <Botao aparencia="secundario" onClick={() => setDialogo(null)}>
              Manter seleção atual
            </Botao>
            <Botao
              aparencia="perigo"
              disabled={ocupado || incerto}
              onClick={() => {
                if (trocaOrigem) aplicarOrigem(trocaOrigem);
                setTrocaOrigem(null);
                setDialogo(null);
              }}
            >
              Trocar e conferir novamente
            </Botao>
          </>
        ) : (
          <>
            <p>
              Os campos ainda não emitidos serão descartados.
              {incerto
                ? " Há uma emissão sem resposta confirmada: consulte as cobranças antes de iniciar outra solicitação."
                : ""}
            </p>
            <Botao aparencia="secundario" onClick={() => setDialogo(null)}>
              Continuar editando cobrança
            </Botao>
            <Botao
              aparencia="perigo"
              disabled={ocupado}
              onClick={() => {
                limpar();
                setDialogo(null);
                if (dialogo === "trocar") {
                  setPaciente(null);
                  setResponsaveis({ itens: [], proximo: null });
                }
                if (dialogo === "sair") router.push(destino);
              }}
            >
              Descartar campos de cobrança
            </Botao>
          </>
        )}
      </Dialogo>
    </div>
  );
}
