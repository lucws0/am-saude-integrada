"use client";
import { useEffect, useId, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Botao, Dialogo, Selo } from "@/shared/ui/componentes";
import { FalhaRequisicao, mutacaoJson } from "@/shared/http/cliente";
import type { DetalheCorrecaoAvulsa } from "@/modules/financeiro/application/concluir-sessao/conferir-correcoes-avulsas";
const rota = "/api/financeiro/correcoes-avulsas";
const dinheiro = (n: number) =>
  new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(n / 100);
const textos: Record<string, string> = {
  erro_registro: "Erro de registro",
  cancelamento_justificado: "Cancelamento justificado",
  erro_emissao: "Erro de emissão",
  solicitacao_paciente: "Solicitação do paciente",
  desistencia: "Desistência",
  compareceu: "Compareceu",
  faltou: "Faltou",
  cancelado: "Cancelado",
  pendente: "Pendente de aplicação",
  aplicada: "Aplicada",
  autorizador_sem_permissao: "Autorizador sem permissão",
  conferencia_alterada: "Conferência alterada",
  retirar_cobertura: "Cobertura retirada",
  restabelecer_cobertura: "Cobertura restabelecida",
  manter_sem_cobertura: "Mantida sem cobertura",
  devolucao_declarada: "Devolução declarada",
  sem_movimentacao_declarada: "Lançamento sem movimentação declarada",
};
const texto = (s: string) => textos[s] ?? s.replaceAll("_", " ");
type Pedido = {
  url: string;
  corpo: Record<string, unknown>;
  titulo: string;
  resumo: string;
  manter: boolean;
  versao: number;
  motivo: string;
};
export function ConferenciaAvulsa({
  inicial,
  usuarioId,
}: {
  inicial: DetalheCorrecaoAvulsa;
  usuarioId: string;
}) {
  const router = useRouter(),
    id = useId();
  const [detalhe, setDetalhe] = useState(inicial);
  const [destino, setDestino] = useState("");
  const [motivoCobertura, setMotivoCobertura] = useState("");
  const [motivoCancelamento, setMotivoCancelamento] = useState("");
  const [declaracoes, setDeclaracoes] = useState<
    Record<string, { disposicao: string; referencia: string }>
  >({});
  const [substituirCobertura, setSubstituirCobertura] = useState(false);
  const [substituirCancelamento, setSubstituirCancelamento] = useState(false);
  const [sujo, setSujo] = useState(false);
  const [ocupado, setOcupado] = useState(false);
  const [pedido, setPedido] = useState<Pedido | null>(null);
  const [pendente, setPendente] = useState<Pedido | null>(null);
  const [confirmado, setConfirmado] = useState(false);
  const [modal, setModal] = useState<"confirmar" | "descartar" | "sair" | null>(null);
  const [saida, setSaida] = useState("");
  const [erro, setErro] = useState("");
  const [aviso, setAviso] = useState("");
  const trava = useRef(false);
  const permitirSaida = useRef(false);
  const erroConfirmacaoRef = useRef<HTMLParagraphElement>(null);
  const erroDescarteRef = useRef<HTMLParagraphElement>(null);
  const erroRef = useRef<HTMLParagraphElement>(null);
  const avisoRef = useRef<HTMLParagraphElement>(null);
  const protegido = sujo || !!pendente || ocupado;
  useEffect(() => {
    if (erro)
      (modal === "confirmar"
        ? erroConfirmacaoRef
        : modal === "descartar"
          ? erroDescarteRef
          : erroRef
      ).current?.focus();
  }, [erro, modal]);
  useEffect(() => {
    if (aviso) avisoRef.current?.focus();
  }, [aviso]);
  useEffect(() => {
    if (!protegido) return;
    const antes = (e: BeforeUnloadEvent) => {
      if (!permitirSaida.current) e.preventDefault();
    };
    const sair = (e: MouseEvent) => {
      if (e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
      const link =
        e.target instanceof Element ? e.target.closest<HTMLAnchorElement>("a[href]") : null;
      if (!link || link.target === "_blank" || link.hasAttribute("download")) return;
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
  async function consultar() {
    const r = await fetch(
      `${rota}?${new URLSearchParams({ tipo: "detalhe", sessaoId: inicial.sessao.id })}`,
      { cache: "no-store" },
    );
    const j = await r.json();
    if (!r.ok) throw new FalhaRequisicao(j.erro ?? "Consulta indisponível.", r.status, j.codigo);
    return j as DetalheCorrecaoAvulsa;
  }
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
          : "Falha de conexão. Preserve o pedido e tente novamente.",
      );
    } finally {
      trava.current = false;
      setOcupado(false);
    }
  }
  function limparFormulario() {
    setSujo(false);
    setDestino("");
    setMotivoCobertura("");
    setMotivoCancelamento("");
    setDeclaracoes({});
    setSubstituirCobertura(false);
    setSubstituirCancelamento(false);
  }
  async function atualizar() {
    await executar(async () => {
      const atual = await consultar();
      setDetalhe(atual);
      setPendente(null);
      setPedido(null);
      setModal(null);
      limparFormulario();
      router.refresh();
      setAviso("Conferência atualizada. Revise a situação antes de preparar outra operação.");
    });
  }
  async function preparar(tipo: "cobertura" | "cancelamento", acao: "aprovar" | "aplicar") {
    await executar(async () => {
      const atual = await consultar();
      if (
        atual.sessao.versao !== detalhe.sessao.versao ||
        atual.cobranca.estado !== detalhe.cobranca.estado ||
        (tipo === "cancelamento" &&
          atual.recebimentos?.assinaturaConferencia !== detalhe.recebimentos?.assinaturaConferencia)
      ) {
        setDetalhe(atual);
        throw new FalhaRequisicao(
          "Os dados mudaram. Revise a conferência atualizada antes de continuar.",
          409,
        );
      }
      setDetalhe(atual);
      const a = tipo === "cobertura" ? atual.cobertura : atual.cancelamento;
      const corpo: Record<string, unknown> = {
        acao,
        usuarioEsperadoId: usuarioId,
        chavePedido: crypto.randomUUID(),
      };
      let caminho = "cobertura";
      if (tipo === "cobertura") {
        if (acao === "aprovar") {
          if (!atual.destinos.includes(destino) || !motivoCobertura)
            throw new FalhaRequisicao("Escolha destino e motivo da correção.", 400);
          if (a && !substituirCobertura)
            throw new FalhaRequisicao("Confirme a substituição da aprovação anterior.", 400);
          Object.assign(corpo, {
            sessaoId: atual.sessao.id,
            versaoSessao: atual.sessao.versao,
            destino,
            motivo: motivoCobertura,
            manterCobranca: true,
            ...(a ? { substituiId: a.id } : {}),
          });
        } else {
          if (!a?.podeAplicar)
            throw new FalhaRequisicao(
              "A aprovação de cobertura não pode ser aplicada. Confira novamente.",
              409,
            );
          Object.assign(corpo, {
            sessaoId: atual.sessao.id,
            versao: atual.sessao.versao,
            status: a.destino,
            motivo: "Correção administrativa avulsa conferida e aprovada com cobrança preservada.",
            aprovacaoAvulsaId: a.id,
          });
        }
      } else {
        const modo = atual.modoCancelamento;
        if (!modo || !atual.recebimentos)
          throw new FalhaRequisicao(atual.bloqueio || "Cancelamento não disponível.", 409);
        caminho = modo === "recebimentos" ? "recebimentos" : "sem-recebimentos";
        if (acao === "aplicar") {
          if (!a?.podeAplicar)
            throw new FalhaRequisicao(
              "A aprovação financeira não pode ser aplicada. Confira novamente.",
              409,
            );
          Object.assign(corpo, { aprovacaoId: a.id, confirmarCancelamento: true });
        } else {
          if (!motivoCancelamento)
            throw new FalhaRequisicao("Escolha o motivo do cancelamento.", 400);
          if (a && !substituirCancelamento)
            throw new FalhaRequisicao("Confirme a substituição da aprovação anterior.", 400);
          Object.assign(corpo, {
            sessaoId: atual.sessao.id,
            versaoSessao: atual.sessao.versao,
            valorConferidoCentavos: atual.cobranca.liquidoCentavos,
            motivo: motivoCancelamento,
            confirmarCancelamento: true,
            ...(a ? { substituiId: a.id } : {}),
          });
          if (modo === "recebimentos") {
            const conciliacoes = atual.recebimentos.pagamentos.map((p) => ({
              pagamentoId: p.pagamentoId,
              ...declaracoes[p.pagamentoId],
            }));
            if (conciliacoes.some((p) => !p.disposicao || !p.referencia?.trim()))
              throw new FalhaRequisicao(
                "Declare a disposição e a referência de todos os pagamentos.",
                400,
              );
            Object.assign(corpo, {
              assinaturaConferida: atual.recebimentos.assinaturaConferencia,
              confirmarConciliacao: true,
              conciliacoes,
            });
          }
        }
      }
      setPedido({
        url: `${rota}/${caminho}`,
        corpo,
        titulo: acao === "aprovar" ? "Confirmar aprovação" : "Confirmar aplicação",
        resumo:
          tipo === "cobertura"
            ? `${texto(atual.sessao.status)} → ${texto(String(acao === "aprovar" ? destino : a!.destino))}. Cobrança integral de ${dinheiro(atual.cobranca.liquidoCentavos)} preservada.`
            : `Cancelar o saldo da cobrança de ${dinheiro(atual.cobranca.liquidoCentavos)}. Pagamentos, estornos e recibos permanecem no histórico.`,
        manter: tipo === "cobertura",
        versao: atual.sessao.versao,
        motivo:
          acao === "aprovar"
            ? tipo === "cobertura"
              ? motivoCobertura
              : motivoCancelamento
            : a!.motivo,
      });
      setConfirmado(false);
      setModal("confirmar");
    });
  }
  async function enviar(p: Pedido) {
    setPendente(p);
    await executar(async () => {
      await mutacaoJson(p.url, "POST", p.corpo);
      const atual = await consultar();
      setDetalhe(atual);
      setPendente(null);
      setPedido(null);
      setModal(null);
      limparFormulario();
      router.refresh();
      setAviso("Operação registrada. Confira a situação atual antes de iniciar outra etapa.");
    });
  }
  const dataHora = (s: string) =>
    new Intl.DateTimeFormat("pt-BR", {
      dateStyle: "short",
      timeStyle: "short",
      timeZone: detalhe.fuso,
    }).format(new Date(s));
  const bloqueado = ocupado || !!pendente;
  return (
    <section className="conferencia-detalhe avulsa-detalhe" aria-labelledby={`${id}-titulo`}>
      <div className="avulsa-resumo">
        <div>
          <p className="especialidades">Sessão selecionada</p>
          <h2 id={`${id}-titulo`}>{detalhe.pacienteNome}</h2>
          <p>
            {detalhe.profissionalNome} · {detalhe.servicoNome}
          </p>
          <p>
            {dataHora(detalhe.sessao.inicio)} · Horários em {detalhe.fuso} · Revisão{" "}
            {detalhe.sessao.versao}
          </p>
        </div>
        <Selo tom={detalhe.cobranca.estado === "cancelado" ? "neutro" : "informacao"}>
          {texto(detalhe.sessao.status)}
        </Selo>
      </div>
      <dl className="conferencia-valores">
        <div>
          <dt>Valor da cobrança</dt>
          <dd>{dinheiro(detalhe.cobranca.liquidoCentavos)}</dd>
        </div>
        <div>
          <dt>Recebido ativo</dt>
          <dd>{dinheiro(detalhe.cobranca.recebidoCentavos)}</dd>
        </div>
        <div>
          <dt>Saldo a receber</dt>
          <dd>{dinheiro(detalhe.cobranca.saldoCentavos)}</dd>
        </div>
        <div>
          <dt>Situação financeira</dt>
          <dd>{texto(detalhe.cobranca.estado)}</dd>
        </div>
      </dl>
      {erro && (
        <p
          ref={erroRef}
          tabIndex={-1}
          role="alert"
          className="avulsa-mensagem avulsa-mensagem--erro"
        >
          {erro}
        </p>
      )}
      {aviso && (
        <p
          ref={avisoRef}
          tabIndex={-1}
          role="status"
          className="avulsa-mensagem avulsa-mensagem--sucesso"
        >
          {aviso}
        </p>
      )}
      {pendente && (
        <aside className="avulsa-mensagem">
          <h3>Pedido preservado</h3>
          <p>
            A resposta não foi confirmada. Reenvie o mesmo pedido ou consulte a situação antes de
            preparar outro.
          </p>
          <div className="avulsa-acoes">
            <Botao disabled={ocupado} onClick={() => void enviar(pendente)}>
              Reenviar o mesmo pedido
            </Botao>
            <Botao aparencia="secundario" disabled={ocupado} onClick={() => setModal("descartar")}>
              Consultar situação e descartar pedido
            </Botao>
          </div>
        </aside>
      )}
      <Botao
        aparencia="secundario"
        disabled={bloqueado}
        onClick={() => (sujo ? setModal("descartar") : void atualizar())}
      >
        Atualizar conferência
      </Botao>
      <section className="avulsa-etapa" aria-labelledby={`${id}-cobertura`}>
        <p className="especialidades">Etapa 1 · Presença</p>
        <h3 id={`${id}-cobertura`}>Corrigir presença mantendo a cobrança</h3>
        <p>A correção de presença preserva integralmente a obrigação financeira.</p>
        {detalhe.ultimaCompensacao && (
          <p>
            Última compensação: {texto(detalhe.ultimaCompensacao.efeito)} ·{" "}
            {dataHora(detalhe.ultimaCompensacao.criadoEm)}.
          </p>
        )}
        {detalhe.cobertura && (
          <div className="avulsa-aprovada">
            <strong>
              {texto(detalhe.cobertura.estado)} · destino {texto(detalhe.cobertura.destino!)}
            </strong>
            <Botao
              disabled={bloqueado || !detalhe.cobertura.podeAplicar}
              onClick={() => void preparar("cobertura", "aplicar")}
            >
              Aplicar correção aprovada
            </Botao>
          </div>
        )}
        {!detalhe.destinos.length ? (
          <p>Nenhuma nova correção de presença disponível para esta situação.</p>
        ) : (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void preparar("cobertura", "aprovar");
            }}
            onChange={() => setSujo(true)}
          >
            <fieldset disabled={bloqueado}>
              <legend>Nova aprovação de cobertura</legend>
              <label htmlFor={`${id}-destino`}>Novo estado da sessão</label>
              <select
                id={`${id}-destino`}
                required
                value={destino}
                onChange={(e) => setDestino(e.target.value)}
              >
                <option value="">Selecione</option>
                {detalhe.destinos.map((d) => (
                  <option key={d} value={d}>
                    {texto(d)}
                  </option>
                ))}
              </select>
              <label htmlFor={`${id}-motivo-cob`}>Motivo da correção</label>
              <select
                id={`${id}-motivo-cob`}
                required
                value={motivoCobertura}
                onChange={(e) => setMotivoCobertura(e.target.value)}
              >
                <option value="">Selecione</option>
                <option value="erro_registro">Erro de registro</option>
                <option value="cancelamento_justificado">Cancelamento justificado</option>
              </select>
              {detalhe.cobertura && (
                <label className="avulsa-check">
                  <input
                    type="checkbox"
                    required
                    checked={substituirCobertura}
                    onChange={(e) => setSubstituirCobertura(e.target.checked)}
                  />
                  Substituir explicitamente a aprovação anterior de cobertura
                </label>
              )}
              <Botao type="submit">Conferir aprovação de cobertura</Botao>
            </fieldset>
          </form>
        )}
      </section>
      <section className="avulsa-etapa" aria-labelledby={`${id}-cancelamento`}>
        <p className="especialidades">Etapa 2 · Financeiro</p>
        <h3 id={`${id}-cancelamento`}>Conferir cancelamento da cobrança</h3>
        {detalhe.bloqueio && <p className="avulsa-mensagem">{detalhe.bloqueio}</p>}
        {detalhe.recebimentos && (
          <>
            <p>
              Estornos contábeis não comprovam devolução bancária. A referência e a disposição são
              declarações administrativas da equipe.
            </p>
            <ul className="avulsa-pagamentos">
              {detalhe.recebimentos.pagamentos.map((p) => (
                <li key={p.pagamentoId}>
                  <strong>{p.recibo ?? "Recibo indisponível"}</strong>
                  <p>
                    {dinheiro(p.valorAlocadoCentavos)} nesta cobrança ·{" "}
                    {p.estorno ? "Estorno registrado" : "Recebimento ativo"}
                    {p.quantidadeCobrancas > 1 ? " · Pagamento compartilhado" : ""}
                  </p>
                  <p>Devolução efetiva: não verificada pelo sistema.</p>
                </li>
              ))}
            </ul>
          </>
        )}
        {detalhe.cancelamento && (
          <div className="avulsa-aprovada">
            <strong>Aprovação financeira: {texto(detalhe.cancelamento.estado)}</strong>
            {detalhe.cancelamento.declaracoes.map((p) => (
              <p key={p.pagamentoId}>
                {texto(p.disposicao)} · referência {p.referencia}
              </p>
            ))}
            <Botao
              aparencia="perigo"
              disabled={bloqueado || !detalhe.cancelamento.podeAplicar}
              onClick={() => void preparar("cancelamento", "aplicar")}
            >
              Aplicar cancelamento aprovado
            </Botao>
          </div>
        )}
        {detalhe.modoCancelamento && detalhe.cobranca.estado !== "cancelado" && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void preparar("cancelamento", "aprovar");
            }}
            onChange={() => setSujo(true)}
          >
            <fieldset disabled={bloqueado}>
              <legend>Nova aprovação financeira</legend>
              <label htmlFor={`${id}-motivo-fin`}>Motivo do cancelamento financeiro</label>
              <select
                id={`${id}-motivo-fin`}
                required
                value={motivoCancelamento}
                onChange={(e) => setMotivoCancelamento(e.target.value)}
              >
                <option value="">Selecione</option>
                <option value="erro_emissao">Erro de emissão</option>
                <option value="solicitacao_paciente">Solicitação do paciente</option>
                <option value="desistencia">Desistência</option>
              </select>
              {detalhe.modoCancelamento === "recebimentos" &&
                detalhe.recebimentos!.pagamentos.map((p, i) => (
                  <fieldset className="avulsa-declaracao" key={p.pagamentoId}>
                    <legend>Conciliação · {p.recibo}</legend>
                    <label htmlFor={`${id}-disposicao-${i}`}>Disposição declarada</label>
                    <select
                      id={`${id}-disposicao-${i}`}
                      required
                      value={declaracoes[p.pagamentoId]?.disposicao ?? ""}
                      onChange={(e) =>
                        setDeclaracoes((d) => ({
                          ...d,
                          [p.pagamentoId]: { ...d[p.pagamentoId], disposicao: e.target.value },
                        }))
                      }
                    >
                      <option value="">Selecione</option>
                      <option value="devolucao_declarada">Devolução declarada</option>
                      {p.estorno?.motivo !== "devolucao" && (
                        <option value="sem_movimentacao_declarada">
                          Lançamento sem movimentação declarada
                        </option>
                      )}
                    </select>
                    <label htmlFor={`${id}-referencia-${i}`}>Referência administrativa</label>
                    <input
                      id={`${id}-referencia-${i}`}
                      required
                      minLength={3}
                      maxLength={80}
                      pattern="[A-Za-z0-9][A-Za-z0-9._:/\-]*"
                      autoComplete="off"
                      value={declaracoes[p.pagamentoId]?.referencia ?? ""}
                      onChange={(e) =>
                        setDeclaracoes((d) => ({
                          ...d,
                          [p.pagamentoId]: { ...d[p.pagamentoId], referencia: e.target.value },
                        }))
                      }
                    />
                    <p>
                      Use o identificador da conferência, sem dados bancários ou informações
                      clínicas.
                    </p>
                  </fieldset>
                ))}
              {detalhe.cancelamento && (
                <label className="avulsa-check">
                  <input
                    type="checkbox"
                    required
                    checked={substituirCancelamento}
                    onChange={(e) => setSubstituirCancelamento(e.target.checked)}
                  />
                  Substituir explicitamente a aprovação financeira anterior
                </label>
              )}
              <Botao type="submit">Conferir aprovação financeira</Botao>
            </fieldset>
          </form>
        )}
      </section>
      <Dialogo
        aberto={modal === "confirmar"}
        titulo={pedido?.titulo ?? "Confirmar operação"}
        descricao="Confira a sessão, o valor e o efeito antes de registrar."
        aoFechar={() => {
          if (!ocupado) setModal(null);
        }}
      >
        {pedido && (
          <>
            <p>
              <strong>{detalhe.pacienteNome}</strong> · {dataHora(detalhe.sessao.inicio)}
            </p>
            <p>
              Revisão {pedido.versao} · Motivo: {texto(pedido.motivo)}
            </p>
            <p>{pedido.resumo}</p>
            {erro && (
              <p
                className="avulsa-mensagem avulsa-mensagem--erro"
                ref={erroConfirmacaoRef}
                tabIndex={-1}
                role="alert"
              >
                {erro}
              </p>
            )}
            <label className="avulsa-check">
              <input
                type="checkbox"
                checked={confirmado}
                disabled={ocupado || !!pendente}
                onChange={(e) => setConfirmado(e.target.checked)}
              />
              {pedido.manter
                ? "Confirmo a correção com a cobrança integral preservada."
                : "Confirmo os valores, as declarações e o cancelamento conferido."}
            </label>
            <Botao
              disabled={!confirmado || ocupado || !!pendente}
              onClick={() => void enviar(pedido)}
            >
              Confirmar operação
            </Botao>
            <Botao aparencia="secundario" disabled={ocupado} onClick={() => setModal(null)}>
              Voltar à conferência
            </Botao>
          </>
        )}
      </Dialogo>
      <Dialogo
        aberto={modal === "descartar"}
        titulo="Consultar situação atual"
        descricao="Os campos locais serão descartados após consultar o registro. Operações já registradas permanecem no histórico."
        aoFechar={() => {
          if (!ocupado) setModal(null);
        }}
      >
        {erro && (
          <p
            className="avulsa-mensagem avulsa-mensagem--erro"
            ref={erroDescarteRef}
            tabIndex={-1}
            role="alert"
          >
            {erro}
          </p>
        )}
        <Botao disabled={ocupado} onClick={() => void atualizar()}>
          Consultar e reconferir
        </Botao>
        <Botao aparencia="secundario" disabled={ocupado} onClick={() => setModal(null)}>
          Continuar editando
        </Botao>
      </Dialogo>
      <Dialogo
        aberto={modal === "sair"}
        titulo="Sair da conferência?"
        descricao="Há campos alterados ou um pedido preservado. Sair descarta os dados locais e não desfaz operações registradas."
        aoFechar={() => setModal(null)}
      >
        <Botao aparencia="secundario" onClick={() => setModal(null)}>
          Continuar na conferência
        </Botao>
        <Botao
          aparencia="perigo"
          onClick={() => {
            setSujo(false);
            setPendente(null);
            permitirSaida.current = true;
            window.location.assign(saida);
          }}
        >
          Sair e descartar dados locais
        </Botao>
      </Dialogo>
    </section>
  );
}
