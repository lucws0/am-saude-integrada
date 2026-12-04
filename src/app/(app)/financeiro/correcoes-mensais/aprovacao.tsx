"use client";

import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { Botao, Dialogo } from "@/shared/ui/componentes";
import { FalhaRequisicao, mutacaoJson } from "@/shared/http/cliente";
import type { criarConferenciaCorrecoesMensais } from "@/modules/financeiro/application/concluir-sessao/conferir-correcoes-mensais";
import { aprovarCorrecaoMensalSchema } from "@/modules/financeiro/domain/concluir-sessao/compensacao-mensal";
import { comandoSessaoSchema, type ComandoSessao } from "@/modules/agenda/domain/estados";

type Detalhe = Awaited<ReturnType<ReturnType<typeof criarConferenciaCorrecoesMensais>["obter"]>>;
type PedidoAprovacao = ReturnType<typeof aprovarCorrecaoMensalSchema.parse> & {
  acao: "aprovar";
  usuarioEsperadoId: string;
};
type PedidoAplicacao = Extract<ComandoSessao, { acao: "corrigir" }> & { usuarioEsperadoId: string };
type Pedido = PedidoAprovacao | PedidoAplicacao;
type Modo = "aprovar" | "aplicar";
type Conferencia = { detalhe: Detalhe; pedido: Pedido };
const rota = "/api/financeiro/correcoes-mensais";
const dinheiro = (v: number) =>
  new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(v / 100);
const situacoes: Record<string, string> = {
  compareceu: "Compareceu",
  faltou: "Faltou",
  cancelado: "Cancelado",
};
const motivos: Record<string, string> = {
  erro_registro: "Erro de registro",
  cancelamento_justificado: "Cancelamento justificado",
};
async function consultar<T>(url: string): Promise<T> {
  const r = await fetch(url, { cache: "no-store" });
  const j = await r.json();
  if (!r.ok) throw new FalhaRequisicao(j.erro ?? "Consulta indisponível.", r.status, j.codigo);
  return j;
}

export function AprovarCorrecaoMensal({
  inicial,
  usuarioId,
  fuso,
}: {
  inicial: Detalhe;
  usuarioId: string;
  fuso: string;
}) {
  const router = useRouter();
  const [contaInicial] = useState(usuarioId);
  const id = useId();
  const [detalhe, setDetalhe] = useState(inicial);
  const [modo, setModo] = useState<Modo>(
    inicial.aprovacaoAtual?.estado === "pendente" && inicial.aprovacaoAtual.podeAplicar
      ? "aplicar"
      : "aprovar",
  );
  const [troca, setTroca] = useState<Modo | null>(null);
  const [justificativa, setJustificativa] = useState("");
  const [destino, setDestino] = useState("");
  const [motivo, setMotivo] = useState("");
  const [sujo, setSujo] = useState(false);
  const [ocupado, setOcupado] = useState(false);
  const [incerto, setIncerto] = useState(false);
  const [negado, setNegado] = useState(false);
  const [reconferir, setReconferir] = useState(false);
  const [confirmado, setConfirmado] = useState(false);
  const [erro, setErro] = useState("");
  const [aviso, setAviso] = useState("");
  const [conferencia, setConferencia] = useState<Conferencia | null>(null);
  const [modal, setModal] = useState<"conferir" | "sair" | null>(null);
  const [saida, setSaida] = useState("");
  const trava = useRef(false);
  const pendente = useRef<Conferencia | null>(null);
  const erroRef = useRef<HTMLParagraphElement>(null);
  const erroModalRef = useRef<HTMLParagraphElement>(null);
  const avisoRef = useRef<HTMLParagraphElement>(null);
  const painelRef = useRef<HTMLDivElement>(null);
  const protegido = sujo || incerto || ocupado;
  const bloqueado = ocupado || incerto || negado || reconferir;
  const dataHora = (s: string) =>
    new Intl.DateTimeFormat("pt-BR", {
      dateStyle: "short",
      timeStyle: "short",
      timeZone: fuso,
    }).format(new Date(s));

  useEffect(() => {
    if (erro) (modal === "conferir" ? erroModalRef : erroRef).current?.focus();
  }, [erro, modal]);
  useEffect(() => {
    if (aviso) avisoRef.current?.focus();
  }, [aviso]);
  useEffect(() => {
    if (!protegido) return;
    const antes = (e: BeforeUnloadEvent) => e.preventDefault();
    const sair = (e: MouseEvent) => {
      if (e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
      const link =
        e.target instanceof Element ? e.target.closest<HTMLAnchorElement>("a[href]") : null;
      if (!link || link.target === "_blank" || link.hasAttribute("download")) return;
      const url = new URL(link.href);
      if (
        url.origin === location.origin &&
        url.pathname === location.pathname &&
        url.search === location.search
      )
        return;
      e.preventDefault();
      e.stopPropagation();
      if (trava.current) return;
      setSaida(link.href);
      setModal("sair");
    };
    window.addEventListener("beforeunload", antes);
    document.addEventListener("click", sair, true);
    return () => {
      window.removeEventListener("beforeunload", antes);
      document.removeEventListener("click", sair, true);
    };
  }, [protegido]);

  async function executar(fn: () => Promise<void>) {
    if (trava.current) return;
    trava.current = true;
    setOcupado(true);
    setErro("");
    setAviso("");
    try {
      await fn();
    } catch (e) {
      setErro(
        e instanceof FalhaRequisicao
          ? e.message
          : "Falha de conexão. Os dados do pedido foram preservados.",
      );
      if (e instanceof FalhaRequisicao && [401, 403].includes(e.status)) setNegado(true);
    } finally {
      trava.current = false;
      setOcupado(false);
    }
  }
  async function mesmaConta() {
    const sessao = await consultar<{ usuario: { id: string } }>("/api/sessao");
    if (sessao.usuario.id !== contaInicial)
      throw new FalhaRequisicao(
        "A conta ativa mudou. Entre novamente com a conta que iniciou esta conferência.",
        401,
      );
  }
  async function lerDetalhe() {
    await mesmaConta();
    return consultar<Detalhe>(
      `${rota}?${new URLSearchParams({ tipo: "detalhe", sessaoId: inicial.sessao.id })}`,
    );
  }
  async function atualizar() {
    await executar(async () => {
      const atual = await lerDetalhe();
      setDetalhe(atual);
      setDestino("");
      setMotivo("");
      setJustificativa("");
      setSujo(false);
      setNegado(false);
      setReconferir(false);
      setConfirmado(false);
      setModal(null);
      pendente.current = null;
      setConferencia(null);
      setAviso("Conferência atualizada. Revise os dados antes de preparar outra operação.");
      router.refresh();
    });
  }
  async function conferir(e: FormEvent) {
    e.preventDefault();
    if (bloqueado) return;
    await executar(async () => {
      const atual = await lerDetalhe();
      if (
        atual.sessao.versao !== detalhe.sessao.versao ||
        atual.sessao.status !== detalhe.sessao.status ||
        atual.aprovacaoAtual?.id !== detalhe.aprovacaoAtual?.id
      ) {
        setReconferir(true);
        throw new FalhaRequisicao(
          "A sessão ou a aprovação mudou. Atualize a conferência antes de preparar outro pedido.",
          409,
        );
      }
      if (!atual.destinosPermitidos.includes(destino))
        throw new FalhaRequisicao("Escolha um destino permitido para esta sessão.", 400);
      const pedido: PedidoAprovacao = {
        acao: "aprovar",
        usuarioEsperadoId: contaInicial,
        ...aprovarCorrecaoMensalSchema.parse({
          chavePedido: crypto.randomUUID(),
          sessaoId: atual.sessao.id,
          versaoSessao: atual.sessao.versao,
          destino,
          motivo,
          manterMensalidade: true,
          ...(atual.aprovacaoAtual ? { substituiId: atual.aprovacaoAtual.id } : {}),
        }),
      };
      const resumo = { detalhe: atual, pedido };
      pendente.current = resumo;
      setConferencia(resumo);
      setConfirmado(false);
      setModal("conferir");
    });
  }
  async function conferirAplicacao(e: FormEvent) {
    e.preventDefault();
    if (bloqueado) return;
    await executar(async () => {
      const atual = await lerDetalhe();
      if (
        atual.sessao.versao !== detalhe.sessao.versao ||
        atual.sessao.status !== detalhe.sessao.status ||
        atual.aprovacaoAtual?.id !== detalhe.aprovacaoAtual?.id
      ) {
        setReconferir(true);
        throw new FalhaRequisicao(
          "A sessão ou a aprovação mudou. Atualize a conferência antes de aplicar.",
          409,
        );
      }
      const a = atual.aprovacaoAtual;
      if (!a || a.estado !== "pendente" || !a.podeAplicar) {
        setReconferir(true);
        throw new FalhaRequisicao(
          "A aprovação não permite aplicação agora. Confira horário, situação e permissões.",
          409,
        );
      }
      const parsed = comandoSessaoSchema.safeParse({
        acao: "corrigir",
        chavePedido: crypto.randomUUID(),
        versao: atual.sessao.versao,
        status: a.destino,
        motivo: justificativa,
        aprovacaoMensalId: a.id,
      });
      if (!parsed.success || parsed.data.acao !== "corrigir")
        throw new FalhaRequisicao(
          "Informe uma justificativa administrativa de 10 a 300 caracteres, em uma única linha.",
          400,
        );
      const resumo: Conferencia = {
        detalhe: atual,
        pedido: { ...parsed.data, usuarioEsperadoId: contaInicial },
      };
      pendente.current = resumo;
      setConferencia(resumo);
      setConfirmado(false);
      setModal("conferir");
    });
  }
  function mudarModo(novo: Modo) {
    if (bloqueado || novo === modo) return;
    if (sujo) {
      setTroca(novo);
      setModal("sair");
      return;
    }
    setModo(novo);
    setErro("");
    setAviso("");
  }
  async function salvar() {
    if (!pendente.current || (!confirmado && !incerto) || negado || reconferir) return;
    await executar(async () => {
      const p = pendente.current!;
      // Nunca reaproveitar um pedido em nome de uma conta diferente após novo login.
      await mesmaConta();
      try {
        const aplicacao = p.pedido.acao === "corrigir";
        const r = await mutacaoJson<{
          id: string;
          reutilizado?: boolean;
          versao?: number;
          novaSessaoId?: string | null;
        }>(
          aplicacao ? `/api/agenda/sessoes/${p.detalhe.sessao.id}/operacao` : rota,
          aplicacao ? "PATCH" : "POST",
          p.pedido,
        );
        if (
          !r ||
          typeof r.id !== "string" ||
          (p.pedido.acao === "corrigir"
            ? r.id !== p.detalhe.sessao.id ||
              r.versao !== p.pedido.versao + 1 ||
              r.novaSessaoId !== null
            : typeof r.reutilizado !== "boolean")
        )
          throw new SyntaxError("Resposta incompleta");
      } catch (e) {
        if (!(e instanceof FalhaRequisicao) || e.status >= 500) setIncerto(true);
        if (e instanceof FalhaRequisicao && e.status === 409) {
          setIncerto(false);
          setReconferir(true);
        }
        throw e;
      }
      pendente.current = null;
      setIncerto(false);
      setSujo(false);
      setConfirmado(false);
      setModal(null);
      setConferencia(null);
      setReconferir(true);
      setAviso(
        p.pedido.acao === "corrigir"
          ? "Correção aplicada. Mensalidade, pagamentos e recibos preservados. Atualize a conferência para consultar o resultado."
          : "Aprovação registrada. A situação da sessão e os valores financeiros permanecem preservados. Atualize a conferência para consultar o histórico.",
      );
      // A confirmação do POST é independente de eventual falha da consulta seguinte.
      router.refresh();
    });
  }
  function fechar() {
    if (trava.current) return;
    setModal(null);
    if (!incerto && !reconferir) {
      pendente.current = null;
      setConferencia(null);
      setConfirmado(false);
    }
    // O botão que abriu o diálogo pode estar desabilitado após uma falha.
    // Devolver o foco a uma ação visível de recuperação fora dos diálogos.
    [...(painelRef.current?.querySelectorAll<HTMLButtonElement>("button:not(:disabled)") ?? [])]
      .sort(
        (a, b) =>
          Number(b.hasAttribute("data-retomar-correcao")) -
          Number(a.hasAttribute("data-retomar-correcao")),
      )
      .find((botao) => !botao.closest("dialog") && botao.getClientRects().length > 0)
      ?.focus();
  }
  function verificarAcesso() {
    return executar(async () => {
      await lerDetalhe();
      setNegado(false);
      setAviso("Acesso verificado. Confira o pedido preservado antes de continuar.");
    });
  }
  const recuperarAcesso = (
    <div className="aprovacao-aviso">
      <p>
        Seu acesso mudou ou expirou.{" "}
        <a href="/login" target="_blank" rel="noopener noreferrer">
          Entrar novamente em outra aba
        </a>{" "}
        com a mesma conta para retomar este pedido.
      </p>
      <Botao disabled={ocupado} aparencia="secundario" onClick={verificarAcesso}>
        Verificar acesso
      </Botao>
    </div>
  );
  const resumo = conferencia;
  const pedidoAprovacao = resumo?.pedido.acao === "aprovar" ? resumo.pedido : null;
  const pedidoAplicacao = resumo?.pedido.acao === "corrigir" ? resumo.pedido : null;
  return (
    <div className="aprovacao-mensal" aria-busy={ocupado} ref={painelRef}>
      <div className="aprovacao-acoes" role="group" aria-label="Operação mensal">
        <Botao
          disabled={bloqueado}
          aria-pressed={modo === "aprovar"}
          aparencia={modo === "aprovar" ? "primario" : "secundario"}
          onClick={() => mudarModo("aprovar")}
        >
          Aprovar ou substituir
        </Botao>
        <Botao
          disabled={bloqueado}
          aria-pressed={modo === "aplicar"}
          aparencia={modo === "aplicar" ? "primario" : "secundario"}
          onClick={() => mudarModo("aplicar")}
        >
          Aplicar aprovação
        </Botao>
      </div>
      <h3>
        {modo === "aplicar" ? "Aplicar correção aprovada" : "Preparar aprovação administrativa"}
      </h3>
      <p>
        {modo === "aplicar"
          ? "A aplicação altera a situação da sessão e registra a compensação de cobertura. Confira a aprovação vigente e justifique a alteração."
          : "A aprovação autoriza uma correção de cobertura. A situação da sessão só muda quando a correção for aplicada na agenda."}
      </p>
      {erro && modal !== "conferir" && (
        <p className="aprovacao-erro" role="alert" tabIndex={-1} ref={erroRef}>
          {erro}
        </p>
      )}
      {aviso && modal !== "conferir" && (
        <p className="aprovacao-aviso" role="status" tabIndex={-1} ref={avisoRef}>
          {aviso}
        </p>
      )}
      {negado && modal !== "conferir" && recuperarAcesso}
      {reconferir && !incerto && modal !== "conferir" && (
        <Botao disabled={ocupado} onClick={atualizar}>
          Atualizar conferência
        </Botao>
      )}
      {incerto && (
        <aside className="aprovacao-aviso aprovacao-incerta">
          <p role="status">
            Resultado ainda não confirmado. Reenvie o mesmo pedido; destino, motivo e chave foram
            preservados. Não inicie outra operação.
          </p>
          <Botao
            data-retomar-correcao
            disabled={ocupado || negado}
            onClick={() => {
              setErro("");
              setModal("conferir");
            }}
          >
            Retomar pedido não confirmado
          </Botao>
        </aside>
      )}
      {modo === "aplicar" ? (
        <>
          {!detalhe.aprovacaoAtual ||
          detalhe.aprovacaoAtual.estado !== "pendente" ||
          !detalhe.aprovacaoAtual.podeAplicar ? (
            <p>
              Não há aprovação aplicável agora. Confira horário, situação da sessão e permissão do
              autorizador.
            </p>
          ) : (
            <form onSubmit={conferirAplicacao}>
              <p>
                <strong>
                  {situacoes[detalhe.sessao.status]} → {situacoes[detalhe.aprovacaoAtual.destino]}
                </strong>{" "}
                · aprovação de {dataHora(detalhe.aprovacaoAtual.criadoEm)}.
              </p>
              <label htmlFor={`${id}-justificativa`}>
                Justificativa administrativa da aplicação
              </label>
              <input
                id={`${id}-justificativa`}
                value={justificativa}
                required
                minLength={10}
                maxLength={300}
                disabled={bloqueado}
                aria-describedby={`${id}-orientacao`}
                onChange={(e) => {
                  setJustificativa(e.target.value);
                  setSujo(true);
                  setConfirmado(false);
                }}
              />
              <p id={`${id}-orientacao`}>
                Use de 10 a 300 caracteres em uma única linha, sem conteúdo clínico.
              </p>
              <Botao type="submit" disabled={bloqueado || justificativa.trim().length < 10}>
                Conferir aplicação
              </Botao>
            </form>
          )}
        </>
      ) : !detalhe.destinosPermitidos.length ? (
        <p>Esta sessão não permite nova aprovação de correção.</p>
      ) : (
        <form onSubmit={conferir}>
          {detalhe.aprovacaoAtual && (
            <p>
              Uma nova aprovação substituirá a aprovação atual de{" "}
              {situacoes[detalhe.aprovacaoAtual.destino]}. O registro anterior permanecerá no
              histórico.
            </p>
          )}
          <div className="aprovacao-campos">
            <div>
              <label htmlFor={`${id}-destino`}>Nova situação autorizada</label>
              <select
                id={`${id}-destino`}
                required
                value={destino}
                disabled={bloqueado}
                onChange={(e) => {
                  setDestino(e.target.value);
                  setSujo(true);
                  setConfirmado(false);
                }}
              >
                <option value="">Selecione o destino</option>
                {detalhe.destinosPermitidos.map((d) => (
                  <option key={d} value={d}>
                    {situacoes[d] ?? d}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor={`${id}-motivo`}>Motivo administrativo</label>
              <select
                id={`${id}-motivo`}
                required
                value={motivo}
                disabled={bloqueado}
                onChange={(e) => {
                  setMotivo(e.target.value);
                  setSujo(true);
                  setConfirmado(false);
                }}
              >
                <option value="">Selecione o motivo</option>
                {Object.entries(motivos).map(([v, n]) => (
                  <option key={v} value={v}>
                    {n}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <Botao type="submit" disabled={bloqueado || !destino || !motivo}>
            {detalhe.aprovacaoAtual ? "Conferir substituição" : "Conferir aprovação"}
          </Botao>
        </form>
      )}
      <Dialogo
        aberto={modal === "conferir"}
        titulo={
          pedidoAplicacao
            ? "Conferir aplicação da correção"
            : pedidoAprovacao?.substituiId
              ? "Conferir substituição de aprovação"
              : "Conferir aprovação mensal"
        }
        descricao={
          pedidoAplicacao
            ? "Esta ação altera a situação da sessão e registra a compensação de cobertura, mantendo a mensalidade integral."
            : "Confira os dados e confirme a manutenção integral da mensalidade. Esta ação registra somente a aprovação."
        }
        aoFechar={fechar}
      >
        {resumo && (
          <>
            <dl className="aprovacao-resumo">
              <div>
                <dt>Paciente</dt>
                <dd>{resumo.detalhe.pacienteNome}</dd>
              </div>
              <div>
                <dt>Atendimento</dt>
                <dd>
                  {resumo.detalhe.profissionalNome} · {resumo.detalhe.servicoNome}
                  <br />
                  {dataHora(resumo.detalhe.sessao.inicio)} · versão{" "}
                  {pedidoAplicacao?.versao ?? pedidoAprovacao?.versaoSessao}
                </dd>
              </div>
              <div>
                <dt>Correção autorizada</dt>
                <dd>
                  {situacoes[resumo.detalhe.sessao.status]} →{" "}
                  {situacoes[pedidoAplicacao?.status ?? pedidoAprovacao!.destino]}
                </dd>
              </div>
              <div>
                <dt>{pedidoAplicacao ? "Justificativa da aplicação" : "Motivo"}</dt>
                <dd>
                  {pedidoAplicacao ? pedidoAplicacao.motivo : motivos[pedidoAprovacao!.motivo]}
                </dd>
              </div>
              <div>
                <dt>Mensalidade preservada</dt>
                <dd>
                  {dinheiro(resumo.detalhe.mensalidade.valorCentavos)} · competência{" "}
                  {resumo.detalhe.mensalidade.competencia}
                  <br />
                  Recebido: {dinheiro(resumo.detalhe.mensalidade.recebidoCentavos)} · Saldo:{" "}
                  {dinheiro(resumo.detalhe.mensalidade.saldoCentavos)}
                </dd>
              </div>
              {(pedidoAplicacao || pedidoAprovacao?.substituiId) && (
                <div>
                  <dt>
                    {pedidoAplicacao
                      ? "Aprovação conferida para aplicação"
                      : "Aprovação que será substituída"}
                  </dt>
                  <dd>
                    {situacoes[resumo.detalhe.aprovacaoAtual!.destino]} ·{" "}
                    {motivos[resumo.detalhe.aprovacaoAtual!.motivo]} ·{" "}
                    {dataHora(resumo.detalhe.aprovacaoAtual!.criadoEm)}
                  </dd>
                </div>
              )}
            </dl>
            <p>Sem desconto, estorno, cancelamento da dívida ou alteração dos recibos.</p>
            {erro && (
              <p className="aprovacao-erro" role="alert" tabIndex={-1} ref={erroModalRef}>
                {erro}
              </p>
            )}
            {aviso && (
              <p className="aprovacao-aviso" role="status" tabIndex={-1} ref={avisoRef}>
                {aviso}
              </p>
            )}
            {negado && recuperarAcesso}
            {reconferir && !incerto && (
              <Botao disabled={ocupado} onClick={atualizar}>
                Atualizar conferência
              </Botao>
            )}
            {incerto && (
              <p className="aprovacao-aviso aprovacao-incerta" role="status">
                Resultado desconhecido. O reenvio usará exatamente o mesmo pedido.
              </p>
            )}
            {!incerto && (
              <label className="aprovacao-check">
                <input
                  type="checkbox"
                  checked={confirmado}
                  disabled={ocupado || negado || reconferir}
                  onChange={(e) => setConfirmado(e.target.checked)}
                />
                {pedidoAplicacao
                  ? "Confirmo aplicar a correção aprovada e manter a mensalidade integral e os valores financeiros apresentados."
                  : "Confirmo manter a mensalidade integral e os valores financeiros apresentados."}
              </label>
            )}
            <div className="aprovacao-acoes">
              <Botao
                disabled={ocupado || negado || reconferir || (!confirmado && !incerto)}
                onClick={salvar}
              >
                {ocupado
                  ? "Registrando operação…"
                  : incerto
                    ? "Reenviar o mesmo pedido"
                    : pedidoAplicacao
                      ? "Confirmar aplicação"
                      : pedidoAprovacao?.substituiId
                        ? "Confirmar substituição"
                        : "Confirmar aprovação"}
              </Botao>
              <Botao aparencia="secundario" disabled={ocupado} onClick={fechar}>
                {incerto ? "Fechar e preservar pedido" : "Voltar à conferência"}
              </Botao>
            </div>
          </>
        )}
      </Dialogo>
      <Dialogo
        aberto={modal === "sair"}
        titulo={troca ? "Trocar de operação?" : "Sair da conferência?"}
        descricao={
          incerto
            ? "O pedido pode ter sido registrado. Ao sair, a chave em memória será perdida. Consulte o histórico antes de iniciar outra aprovação."
            : "O rascunho desta aprovação será descartado ao sair."
        }
        aoFechar={() => {
          setModal(null);
          setTroca(null);
        }}
      >
        <div className="aprovacao-acoes">
          <Botao
            onClick={() => {
              setModal(null);
              setTroca(null);
            }}
          >
            Continuar na conferência
          </Botao>
          <Botao
            aparencia="secundario"
            onClick={() => {
              setSujo(false);
              setIncerto(false);
              setModal(null);
              setErro("");
              setAviso("");
              setDestino("");
              setMotivo("");
              setJustificativa("");
              setConfirmado(false);
              pendente.current = null;
              setConferencia(null);
              if (troca) {
                setModo(troca);
                setTroca(null);
              } else router.push(saida);
            }}
          >
            {troca ? "Trocar e descartar rascunho" : "Sair e descartar rascunho"}
          </Botao>
        </div>
      </Dialogo>
    </div>
  );
}
