"use client";
import { useEffect, useRef, useState } from "react";
import { Botao, EstadoTela, Selo } from "@/shared/ui/componentes";
import { FalhaRequisicao, mutacaoJson } from "@/shared/http/cliente";
import { formatarCentavos } from "@/modules/financeiro/domain/precos";
import type { ListaSessoesConciliacaoLegado as Lista } from "@/modules/financeiro/application/sessoes-conciliacao-legado";
import type { criarConciliacaoLegado } from "@/modules/financeiro/application/conciliacao-legado";
type Revisao = Awaited<ReturnType<ReturnType<typeof criarConciliacaoLegado>["conferir"]>>;
type Pedido = {
  eventoId: string;
  itemCobrancaId: string;
  versaoSessao: number;
  chavePedido: string;
  motivo: "cobranca_manual_correspondente";
  confirmarVinculo: true;
  usuarioEsperadoId: string;
};
const rota = "/api/financeiro/legado/conciliacao";
function novaChave() {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  const h = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}
async function ler<T>(url: string): Promise<T> {
  try {
    const r = await fetch(url, { cache: "no-store" }),
      j = await r.json();
    if (!r.ok)
      throw new FalhaRequisicao(j.erro ?? "Não foi possível consultar a conciliação.", r.status);
    return j;
  } catch (e) {
    if (e instanceof FalhaRequisicao) throw e;
    throw new Error("A consulta não respondeu. Tente novamente.");
  }
}
export function ConciliacaoLegado({
  itemId,
  usuarioId,
  aoFechar,
  aoNegar,
  aoRestabelecer,
  aoConcluir,
}: {
  itemId: string;
  usuarioId: string;
  aoFechar: () => void;
  aoNegar: () => void;
  aoRestabelecer: () => void;
  aoConcluir: () => Promise<void>;
}) {
  const [lista, setLista] = useState<Lista | null>(null),
    [escolha, setEscolha] = useState(""),
    [revisao, setRevisao] = useState<Revisao | null>(null),
    [confirmado, setConfirmado] = useState(false),
    [ocupado, setOcupado] = useState(false),
    [erro, setErro] = useState(""),
    [aviso, setAviso] = useState(""),
    [pendente, setPendente] = useState<Pedido | null>(null),
    [negado, setNegado] = useState(false),
    [concluido, setConcluido] = useState(false);
  const trava = useRef(false),
    pedidoRef = useRef<Pedido | null>(null),
    tituloRef = useRef<HTMLHeadingElement>(null),
    erroRef = useRef<HTMLParagraphElement>(null),
    revisaoRef = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    tituloRef.current?.focus();
  }, []);
  useEffect(() => {
    if (erro) erroRef.current?.focus();
  }, [erro]);
  useEffect(() => {
    if (revisao) revisaoRef.current?.focus();
  }, [revisao]);
  useEffect(() => {
    if (!pendente) return;
    function antes(e: BeforeUnloadEvent) {
      e.preventDefault();
    }
    function link(e: MouseEvent) {
      if ((e.target as Element)?.closest?.("a[href]")) {
        e.preventDefault();
        setErro("Resolva o pedido pendente antes de sair desta página.");
      }
    }
    window.addEventListener("beforeunload", antes);
    document.addEventListener("click", link, true);
    return () => {
      window.removeEventListener("beforeunload", antes);
      document.removeEventListener("click", link, true);
    };
  }, [pendente]);
  function negar() {
    setNegado(true);
    setConfirmado(false);
    aoNegar();
  }
  async function executar(acao: () => Promise<void>) {
    if (trava.current) return;
    trava.current = true;
    setOcupado(true);
    setErro("");
    setAviso("");
    try {
      await acao();
    } catch (e) {
      setErro(e instanceof Error ? e.message : "A consulta não respondeu. Tente novamente.");
      if (e instanceof FalhaRequisicao && [401, 403].includes(e.status)) negar();
    } finally {
      trava.current = false;
      setOcupado(false);
    }
  }
  async function acessoOriginal() {
    const sessao = await ler<{ usuario: { id: string } }>("/api/sessao");
    if (sessao.usuario.id !== usuarioId)
      throw new FalhaRequisicao("Retome o acesso com a conta que iniciou esta conferência.", 403);
    await ler("/api/financeiro/legado?tipo=resumo");
  }
  async function carregar(depois?: string) {
    await executar(async () => {
      await acessoOriginal();
      if (!depois) {
        setRevisao(null);
        setConfirmado(false);
      }
      const url =
        rota +
        "/sessoes?" +
        new URLSearchParams({ itemCobrancaId: itemId, ...(depois ? { depois } : {}) });
      let atual: Lista;
      try {
        atual = await ler<Lista>(url);
      } catch (e) {
        if (!(e instanceof FalhaRequisicao) || e.status !== 403) throw e;
        await acessoOriginal();
        if (!depois) {
          setLista(null);
          setEscolha("");
          setRevisao(null);
          setConfirmado(false);
          throw new Error(
            "Este item não está mais disponível. Atualize o diagnóstico e feche a conferência para escolher outro item.",
          );
        }
        atual = await ler<Lista>(
          rota + "/sessoes?" + new URLSearchParams({ itemCobrancaId: itemId }),
        );
        setEscolha("");
        setRevisao(null);
        setConfirmado(false);
        setAviso("A lista mudou. Escolha novamente na primeira página atualizada.");
        setLista(atual);
        return;
      }
      setLista(
        depois && lista
          ? {
              ...atual,
              itens: [
                ...lista.itens,
                ...atual.itens.filter((s) => !lista.itens.some((a) => a.id === s.id)),
              ],
            }
          : atual,
      );
      if (!depois) {
        setEscolha("");
        setRevisao(null);
        setConfirmado(false);
      }
      setAviso(
        atual.itens.length
          ? "Sessões disponíveis para conferência. A escolha não cria vínculo."
          : "Nenhuma sessão disponível neste contexto. Atualize o diagnóstico para conferir mudanças.",
      );
    });
  }
  async function conferir() {
    await executar(async () => {
      setRevisao(null);
      setConfirmado(false);
      await acessoOriginal();
      const s = lista?.itens.find((s) => s.id === escolha);
      if (!s) throw new Error("Escolha uma sessão para conferir.");
      const r = await ler<Revisao>(
        rota + "?" + new URLSearchParams({ itemCobrancaId: itemId, eventoId: s.eventoId }),
      );
      if (r.sessao.versao !== s.versao || !r.permiteVinculoConferido)
        throw new Error("A sessão ou cobrança mudou. Atualize a lista e confira novamente.");
      setRevisao(r);
    });
  }
  async function enviar(pedido: Pedido) {
    await executar(async () => {
      pedidoRef.current = pedido;
      setPendente(pedido);
      try {
        await mutacaoJson(rota, "POST", pedido);
      } catch (e) {
        if (e instanceof FalhaRequisicao && [400, 409, 413, 415].includes(e.status)) {
          pedidoRef.current = null;
          setPendente(null);
          setRevisao(null);
          setConfirmado(false);
        }
        if (e instanceof FalhaRequisicao) throw e;
        throw new Error("O envio não respondeu. Preserve o pedido e reenvie a mesma solicitação.");
      }
      pedidoRef.current = null;
      setPendente(null);
      setRevisao(null);
      setConcluido(true);
      setAviso("Vínculo registrado. Cobrança, pagamentos e histórico foram preservados.");
      await aoConcluir();
      tituloRef.current?.focus();
    });
  }
  const bloqueado = ocupado || !!pendente || negado || concluido;
  const horario = (s: string) =>
    new Intl.DateTimeFormat("pt-BR", {
      dateStyle: "short",
      timeStyle: "short",
      timeZone: lista?.fusoHorario ?? "America/Maceio",
    }).format(new Date(s));
  return (
    <section
      className="conciliacao-legado"
      aria-labelledby="titulo-conciliacao"
      aria-busy={ocupado}
    >
      <header className="legado-titulo">
        <h2 id="titulo-conciliacao" tabIndex={-1} ref={tituloRef}>
          {concluido ? "Vínculo registrado" : "Conciliar item com sessão"}
        </h2>
        <Selo>
          {concluido
            ? "Registrado"
            : pendente
              ? "Resultado pendente"
              : "Conferência administrativa"}
        </Selo>
      </header>
      {erro && (
        <p role="alert" ref={erroRef} tabIndex={-1} className="erro-prontuario">
          {erro}
        </p>
      )}
      <p role="status">{ocupado ? "Conferindo informações…" : aviso}</p>
      {negado ? (
        <EstadoTela
          tipo="negado"
          titulo="Acesso à conciliação indisponível"
          descricao={`Os dados foram ocultados. Em outra aba, restabeleça o acesso com a conta original para retomar a conferência${pendente ? " e resolver o mesmo pedido" : ""}.`}
          acao={
            <Botao
              disabled={ocupado}
              onClick={() =>
                void executar(async () => {
                  await acessoOriginal();
                  setNegado(false);
                  aoRestabelecer();
                })
              }
            >
              Verificar acesso e retomar
            </Botao>
          }
        />
      ) : concluido ? (
        <p>Confira o diagnóstico atualizado antes de iniciar outra conciliação.</p>
      ) : (
        <>
          <p className="ajuda-legado">
            Escolha uma sessão e confira sua correspondência com o item. Valor ou data semelhantes
            não comprovam o vínculo. Esta ação identifica a origem da dívida existente.
          </p>
          {!lista ? (
            <Botao disabled={bloqueado} onClick={() => void carregar()}>
              Buscar sessões para este item
            </Botao>
          ) : (
            <>
              <dl className="contexto-conciliacao">
                <div>
                  <dt>Paciente</dt>
                  <dd>{lista.contexto.pacienteNome}</dd>
                </div>
                <div>
                  <dt>Serviço</dt>
                  <dd>{lista.contexto.servicoNome}</dd>
                </div>
                <div>
                  <dt>Profissional</dt>
                  <dd>{lista.contexto.profissionalNome}</dd>
                </div>
              </dl>
              {!revisao && (
                <>
                  <h3>1. Escolha a sessão</h3>
                  <p className="ajuda-legado">
                    Horários em {lista.fusoHorario}. Apenas sessões concluídas disponíveis para
                    conferência.
                  </p>
                  {!lista.itens.length ? (
                    <p className="legado-vazio">
                      Nenhuma sessão disponível. Uma lista vazia não certifica o legado nem libera a
                      ativação.
                    </p>
                  ) : (
                    <fieldset className="sessoes-conciliacao" disabled={bloqueado}>
                      <legend>Sessões para conciliação</legend>
                      {lista.itens.map((s) => (
                        <label key={s.id}>
                          <input
                            type="radio"
                            name="sessao-conciliacao"
                            value={s.id}
                            checked={escolha === s.id}
                            onChange={() => {
                              setEscolha(s.id);
                              setRevisao(null);
                              setConfirmado(false);
                              setErro("");
                            }}
                          />
                          <span>
                            <strong>{horario(s.inicio)}</strong>
                            <span>Até {horario(s.fim)} · Compareceu</span>
                          </span>
                        </label>
                      ))}
                    </fieldset>
                  )}
                  <div className="acoes-conciliacao">
                    <Botao
                      aparencia="secundario"
                      disabled={bloqueado}
                      onClick={() => void carregar()}
                    >
                      Atualizar sessões
                    </Botao>
                    {lista.proximo && (
                      <Botao
                        aparencia="secundario"
                        disabled={bloqueado}
                        onClick={() => void carregar(lista.proximo!)}
                      >
                        Mais sessões
                      </Botao>
                    )}
                    <Botao disabled={bloqueado || !escolha} onClick={() => void conferir()}>
                      Conferir vínculo
                    </Botao>
                  </div>
                </>
              )}
              {revisao && (
                <Botao
                  aparencia="secundario"
                  disabled={bloqueado}
                  onClick={() => {
                    setRevisao(null);
                    setConfirmado(false);
                  }}
                >
                  Trocar sessão
                </Botao>
              )}
            </>
          )}
          {revisao && (
            <section className="revisao-conciliacao" aria-labelledby="revisao-conciliacao">
              <h3 id="revisao-conciliacao" ref={revisaoRef} tabIndex={-1}>
                2. Revise e confirme o vínculo
              </h3>
              <p>
                <strong>Sessão:</strong> {horario(revisao.sessao.inicio)} até{" "}
                {horario(revisao.sessao.fim)}
              </p>
              <p>
                Referência da cobrança: {revisao.item.cobrancaId.slice(-8)} · Item:{" "}
                {itemId.slice(-8)}
              </p>
              <p className="rotulo-valores-legado">Valores atuais da cobrança inteira</p>
              <dl className="valores-legado">
                {(
                  [
                    ["Bruto", revisao.item.cobranca.brutoCentavos],
                    ["Desconto", revisao.item.cobranca.descontoCentavos],
                    ["Líquido", revisao.item.cobranca.liquidoCentavos],
                    ["Recebido", revisao.item.cobranca.recebidoCentavos],
                    ["Saldo", revisao.item.cobranca.saldoCentavos],
                  ] as const
                ).map(([nome, valor]) => (
                  <div key={nome}>
                    <dt>{nome}</dt>
                    <dd>{formatarCentavos(valor)}</dd>
                  </div>
                ))}
              </dl>
              <p className="legado-limite">
                O vínculo identifica a origem. Valores, pagamentos e recibos permanecem no
                histórico. A política global não será ativada.
              </p>
              <label className="confirmacao-conciliacao">
                <input
                  type="checkbox"
                  disabled={bloqueado}
                  checked={confirmado}
                  onChange={(e) => setConfirmado(e.target.checked)}
                />
                Conferi paciente, serviço, profissional, sessão e cobrança correspondente.
              </label>
              <Botao
                disabled={bloqueado || !confirmado}
                onClick={() => {
                  if (!revisao || !confirmado || trava.current || pedidoRef.current) return;
                  void enviar({
                    eventoId: revisao.eventoId,
                    itemCobrancaId: itemId,
                    versaoSessao: revisao.sessao.versao,
                    chavePedido: novaChave(),
                    motivo: "cobranca_manual_correspondente",
                    confirmarVinculo: true,
                    usuarioEsperadoId: usuarioId,
                  });
                }}
              >
                Confirmar vínculo
              </Botao>
            </section>
          )}
          {pendente && (
            <div className="legado-aviso">
              <h3>Resolva o pedido pendente</h3>
              <p>
                O resultado ainda não foi confirmado. Mantenha esta página aberta e reenvie a mesma
                solicitação para consultar ou concluir o vínculo sem duplicação.
              </p>
              <Botao disabled={ocupado} onClick={() => void enviar(pendente)}>
                Reenviar a mesma solicitação
              </Botao>
            </div>
          )}
        </>
      )}
      <div className="acoes-conciliacao">
        {erro && !negado && !pendente && !concluido && (
          <Botao
            aparencia="secundario"
            disabled={ocupado}
            onClick={() => void executar(aoConcluir)}
          >
            Atualizar diagnóstico da clínica
          </Botao>
        )}
        {concluido && !negado && (
          <Botao
            aparencia="secundario"
            disabled={ocupado}
            onClick={() => void executar(aoConcluir)}
          >
            Atualizar diagnóstico
          </Botao>
        )}
        <Botao aparencia="secundario" disabled={ocupado || !!pendente} onClick={aoFechar}>
          Fechar conferência
        </Botao>
      </div>
    </section>
  );
}
