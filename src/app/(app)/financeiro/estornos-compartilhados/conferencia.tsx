"use client";
import { useRef, useState, type FormEvent } from "react";
import { mutacaoJson, FalhaRequisicao } from "@/shared/http/cliente";
import type { Fonte } from "@/modules/financeiro/domain/estornos-compartilhados/plano";
const rota = "/api/financeiro/estornos-compartilhados";
const dinheiro = (n: number) =>
  new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(n / 100);
type Execucao = {
  propostaAprovadaId: string;
  fonteAtualHash: string;
  totalCentavos: number;
  aplicavel: boolean;
  bloqueio: string | null;
};
type Plano = {
  id: string;
  totalCentavos: number;
  itens: { alocacaoId: string; cobrancaId: string; valorCentavos: number }[];
};
type Resposta = { id?: string; fonte?: Fonte; plano?: Omit<Plano, "id"> } & Partial<Execucao>;
export function ConferenciaEstornos({
  usuarioId,
  podeAprovar,
}: {
  usuarioId: string;
  podeAprovar: boolean;
}) {
  const [plano, setPlano] = useState<Plano | null>(null);
  const [fonte, setFonte] = useState<Fonte | null>(null),
    [valores, setValores] = useState<Record<string, string>>({});
  const [proposta, setProposta] = useState(""),
    [aprovada, setAprovada] = useState(""),
    [execucao, setExecucao] = useState<Execucao | null>(null);
  const [ocupado, setOcupado] = useState(false),
    [erro, setErro] = useState(""),
    [aviso, setAviso] = useState("");
  const [etapaMensagem, setEtapaMensagem] = useState<
    "consulta" | "selecionar" | "aprovar" | "aplicar"
  >("consulta");
  const [pendente, setPendente] = useState<Record<string, unknown> | null>(null);
  const trava = useRef(false);
  async function enviar(corpo: Record<string, unknown>) {
    if (trava.current) return;
    trava.current = true;
    setOcupado(true);
    setErro("");
    setAviso("");
    setEtapaMensagem(
      corpo.acao === "solicitar"
        ? "selecionar"
        : corpo.acao === "aprovar" || corpo.acao === "obter_proposta"
          ? "aprovar"
          : corpo.acao === "conferir_execucao" || corpo.acao === "aplicar"
            ? "aplicar"
            : "consulta",
    );
    setPendente(corpo);
    try {
      const r = await mutacaoJson<Resposta>(rota, "POST", corpo);
      setPendente(null);
      if (corpo.acao === "conferir") {
        setFonte(r.fonte ?? null);
        setPlano(null);
        setValores({});
        setProposta("");
        setAprovada("");
        setExecucao(null);
      }
      if (corpo.acao === "obter_proposta" || corpo.acao === "solicitar") {
        if (r.plano && r.id) setPlano({ ...r.plano, id: r.id });
      }
      if (corpo.acao === "solicitar") {
        setProposta(r.id!);
        setAprovada("");
        setExecucao(null);
        setAviso("Plano solicitado e preservado. Ainda sem efeito financeiro.");
      }
      if (corpo.acao === "aprovar") {
        setAprovada(r.id!);
        setExecucao(null);
        setAviso("Plano aprovado. Confira a execução antes de aplicar.");
      }
      if (corpo.acao === "conferir_execucao") setExecucao(r as Execucao);
      if (corpo.acao === "aplicar") {
        setExecucao(null);
        setFonte(null);
        setProposta("");
        setAprovada("");
        setAviso(`Reversão contábil aplicada: ${r.id}. Transferência ou devolução não comprovada.`);
      }
    } catch (e) {
      setErro(e instanceof Error ? e.message : "Resposta indisponível. Retente o mesmo pedido.");
      if (e instanceof FalhaRequisicao && e.status < 500) setPendente(null);
      if (e instanceof FalhaRequisicao && [401, 403].includes(e.status)) {
        setFonte(null);
        setExecucao(null);
        setAprovada("");
        setProposta("");
      }
    } finally {
      trava.current = false;
      setOcupado(false);
    }
  }
  const comando = (acao: string, dados: Record<string, unknown>) =>
    void enviar({ acao, usuarioEsperadoId: usuarioId, ...dados });
  function consultar(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setFonte(null);
    setExecucao(null);
    setPlano(null);
    setProposta("");
    setAprovada("");
    const f = new FormData(e.currentTarget);
    comando("conferir", { pagamentoId: f.get("pagamentoId") });
  }
  function solicitar(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!fonte) return;
    const f = new FormData(e.currentTarget);
    comando("solicitar", {
      pagamentoId: fonte.pagamentoId,
      chavePedido: crypto.randomUUID(),
      motivo: f.get("motivo"),
      alocacoes: fonte.alocacoes
        .filter((a) => Number(valores[a.id]) > 0)
        .map((a) => ({ alocacaoId: a.id, valorCentavos: Number(valores[a.id]) })),
    });
  }
  const bloqueado = ocupado || !!pendente;
  const feedback = (
    <>
      {erro && <p role="alert">{erro}</p>}
      {(ocupado || aviso) && (
        <p role="status" className={aviso ? "operacao-sucesso" : undefined}>
          {ocupado ? "Processando…" : aviso}
        </p>
      )}
      {pendente && !ocupado && (
        <aside>
          <p>A resposta não foi confirmada. Retente o mesmo pedido para evitar duplicidade.</p>
          <button type="button" onClick={() => void enviar(pendente)}>
            Retentar o mesmo pedido
          </button>
        </aside>
      )}
    </>
  );
  const etapaVisivel =
    etapaMensagem === "selecionar"
      ? Boolean(fonte && !fonte.estornado)
      : etapaMensagem === "aprovar"
        ? podeAprovar
        : etapaMensagem === "aplicar"
          ? Boolean(aprovada)
          : false;
  return (
    <>
      <form onSubmit={consultar}>
        <label htmlFor="pagamentoId">Identificador do pagamento</label>
        <input id="pagamentoId" name="pagamentoId" required maxLength={36} disabled={bloqueado} />
        <button disabled={bloqueado}>1. Conferir pagamento</button>
      </form>
      {!etapaVisivel && feedback}
      {fonte && (
        <section>
          <h2>Selecionar parcelas</h2>
          <p>
            Recebimento original: {dinheiro(fonte.valorCentavos)}. Informe zero nas parcelas que
            devem permanecer intactas.
          </p>
          {fonte.estornado ? (
            <p role="alert">O pagamento já foi estornado integralmente.</p>
          ) : (
            <form onSubmit={solicitar}>
              <fieldset disabled={bloqueado}>
                <legend>Valores por cobrança</legend>
                {fonte.alocacoes.map((a) => (
                  <label key={a.id}>
                    Cobrança {a.cobrancaId}
                    <br />
                    Recebido líquido: {dinheiro(a.valorCentavos - a.estornadoCentavos)}
                    <br />
                    Valor a reverter em centavos
                    <input
                      type="number"
                      inputMode="numeric"
                      min={0}
                      step={1}
                      max={a.valorCentavos - a.estornadoCentavos}
                      value={valores[a.id] ?? "0"}
                      onChange={(e) => {
                        setValores({ ...valores, [a.id]: e.target.value });
                        setProposta("");
                        setAprovada("");
                        setExecucao(null);
                      }}
                    />
                  </label>
                ))}
                <label htmlFor="motivo">Motivo</label>
                <select
                  id="motivo"
                  name="motivo"
                  onChange={() => {
                    setProposta("");
                    setAprovada("");
                    setExecucao(null);
                    setPlano(null);
                  }}
                >
                  <option value="erro_alocacao">Erro de alocação</option>
                  <option value="devolucao_solicitada">Devolução solicitada</option>
                </select>
                <button>2. Solicitar plano selecionado</button>
              </fieldset>
            </form>
          )}
          {etapaMensagem === "selecionar" && !fonte.estornado && feedback}
        </section>
      )}
      {podeAprovar && (
        <section>
          <h2>Aprovação administrativa</h2>
          <label htmlFor="proposta">Identificador da solicitação preservada</label>
          <input
            id="proposta"
            value={proposta}
            onChange={(e) => {
              setPlano(null);
              setProposta(e.target.value);
              setAprovada("");
              setExecucao(null);
            }}
            maxLength={36}
            disabled={bloqueado}
          />
          <button
            type="button"
            disabled={bloqueado || !proposta}
            onClick={() => comando("obter_proposta", { id: proposta })}
          >
            Conferir plano preservado
          </button>
          {plano && plano.id === proposta && (
            <div>
              <p>
                Total preservado: <strong>{dinheiro(plano.totalCentavos)}</strong>
              </p>
              <ul>
                {plano.itens.map((i) => (
                  <li key={i.alocacaoId}>
                    Cobrança {i.cobrancaId}: {dinheiro(i.valorCentavos)}
                  </li>
                ))}
              </ul>
            </div>
          )}
          <button
            type="button"
            disabled={bloqueado || !proposta || plano?.id !== proposta}
            onClick={() =>
              comando("aprovar", { id: proposta, versao: 1, chavePedido: crypto.randomUUID() })
            }
          >
            3. Aprovar a versão conferida
          </button>
          {etapaMensagem === "aprovar" && feedback}
        </section>
      )}
      {aprovada && (
        <section>
          <h2>Execução da reversão</h2>
          <button
            type="button"
            disabled={bloqueado}
            onClick={() => {
              setExecucao(null);
              comando("conferir_execucao", { propostaAprovadaId: aprovada });
            }}
          >
            4. Conferir disponibilidade atual
          </button>
          {execucao && (
            <>
              <p>
                Total a reverter: <strong>{dinheiro(execucao.totalCentavos)}</strong>
              </p>
              {!execucao.aplicavel ? (
                <p role="alert">
                  Pacote sem autorização comercial verificável. A aplicação continua bloqueada.
                </p>
              ) : (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    comando("aplicar", {
                      propostaAprovadaId: execucao.propostaAprovadaId,
                      fonteAtualHash: execucao.fonteAtualHash,
                      chavePedido: crypto.randomUUID(),
                      confirmarReversaoContabil: true,
                    });
                  }}
                >
                  <fieldset disabled={bloqueado}>
                    <legend>Aplicação explícita</legend>
                    <label>
                      <input type="checkbox" required />
                      Confirmo a reversão contábil deste total. Isso não comprova devolução de
                      dinheiro.
                    </label>
                    <button>5. Aplicar reversão contábil</button>
                  </fieldset>
                </form>
              )}
            </>
          )}
          {etapaMensagem === "aplicar" && feedback}
        </section>
      )}
    </>
  );
}
