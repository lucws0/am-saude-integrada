"use client";
import { useRef, useState, type FormEvent } from "react";
import { FalhaRequisicao, mutacaoJson } from "@/shared/http/cliente";
import type { DetalheRegraA } from "@/modules/financeiro/application/ressarcimentos-pacotes/encerrar";
const rota = "/api/financeiro/ressarcimentos-pacotes/regra-a";
const dinheiro = (n: number) =>
  new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(n / 100);
export function EncerramentoRegraA({ usuarioId }: { usuarioId: string }) {
  const [pacoteId, setPacoteId] = useState("");
  const [dados, setDados] = useState<DetalheRegraA | null>(null);
  const [ocupado, setOcupado] = useState(false),
    [erro, setErro] = useState(""),
    [aviso, setAviso] = useState("");
  const [pendente, setPendente] = useState<Record<string, unknown> | null>(null);
  const trava = useRef(false);
  async function consultar(id: string) {
    const r = await fetch(`${rota}?pacoteId=${encodeURIComponent(id)}`, { cache: "no-store" }),
      d = await r.json();
    if (!r.ok) throw new FalhaRequisicao(d.erro ?? "Conferência indisponível.", r.status);
    setDados(d);
  }
  async function carregar(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (trava.current || pendente) return;
    trava.current = true;
    setOcupado(true);
    setDados(null);
    setErro("");
    setAviso("");
    try {
      await consultar(pacoteId);
    } catch (e) {
      setErro(e instanceof Error ? e.message : "Conferência indisponível.");
    } finally {
      trava.current = false;
      setOcupado(false);
    }
  }
  async function enviar(corpo: Record<string, unknown>) {
    if (trava.current) return;
    trava.current = true;
    setOcupado(true);
    setErro("");
    setAviso("");
    setPendente(corpo);
    try {
      const r = await mutacaoJson<{ valorCentavos: number }>(rota, "POST", corpo);
      setPendente(null);
      setDados(null);
      setAviso(
        `Pacote encerrado. Reversão contábil de ${dinheiro(r.valorCentavos)} registrada e cobrança compensada. Confira a transferência ao paciente separadamente.`,
      );
      await consultar(String(corpo.pacoteId));
    } catch (e) {
      setErro(e instanceof Error ? e.message : "Resposta indisponível. Retente o mesmo pedido.");
      if (e instanceof FalhaRequisicao && e.status < 500) setPendente(null);
      if (e instanceof FalhaRequisicao && [401, 403, 409].includes(e.status)) setDados(null);
    } finally {
      trava.current = false;
      setOcupado(false);
    }
  }
  function aplicar(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!dados?.plano || !dados.fonteHash || pendente) return;
    const f = new FormData(e.currentTarget);
    void enviar({
      pacoteId: dados.plano.pacoteId,
      usuarioEsperadoId: usuarioId,
      chavePedido: crypto.randomUUID(),
      fonteHash: dados.fonteHash,
      confirmarEncerramento: f.get("encerrar") === "on",
      confirmarReversaoContabil: f.get("reverter") === "on",
    });
  }
  return (
    <section aria-labelledby="regra-a-titulo">
      <h2 id="regra-a-titulo">Encerrar pacote e ressarcir sessões não utilizadas</h2>
      <p>
        O valor usa o preço original da venda. Sessões utilizadas e seus repasses permanecem
        preservados. As unidades encerradas não poderão ser reservadas novamente.
      </p>
      <form onSubmit={carregar}>
        <label htmlFor="pacote-regra-a">Identificador do pacote</label>
        <input
          id="pacote-regra-a"
          required
          maxLength={36}
          value={pacoteId}
          onChange={(e) => {
            setPacoteId(e.target.value);
            setDados(null);
          }}
          disabled={ocupado || !!pendente}
        />
        <button disabled={ocupado || !!pendente}>
          {ocupado ? "Aguarde…" : "Calcular encerramento"}
        </button>
      </form>
      {erro && <p role="alert">{erro}</p>}
      {aviso && <p role="status">{aviso}</p>}
      {pendente && (
        <aside>
          <p>
            Resposta ainda não confirmada. Retente o mesmo pedido para consultar ou concluir sua
            aplicação, sem duplicar a reversão.
          </p>
          <button disabled={ocupado} onClick={() => void enviar(pendente)}>
            Retentar pedido preservado
          </button>
        </aside>
      )}
      {dados?.bloqueio && <p role="status">{dados.bloqueio}</p>}
      {dados?.encerramento && (
        <p role="status">
          Pacote encerrado em {dados.encerramento.criadoEm}. {dados.encerramento.unidadesEncerradas}{" "}
          unidades encerradas; reversão contábil de {dinheiro(dados.encerramento.creditoCentavos)}.
        </p>
      )}
      {dados?.plano && (
        <>
          <dl>
            <dt>Sessões utilizadas / a encerrar</dt>
            <dd>
              {dados.plano.unidadesUtilizadas} / {dados.plano.unidadesAEncerrar}
            </dd>
            <dt>Preço unitário original</dt>
            <dd>{dinheiro(dados.plano.precoUnitarioOriginalCentavos)}</dd>
            <dt>Ressarcimento contábil e compensação da cobrança</dt>
            <dd>{dinheiro(dados.plano.ressarcimentoCentavos)}</dd>
            <dt>Obrigação após o encerramento</dt>
            <dd>{dinheiro(dados.plano.obrigacaoAposCentavos)}</dd>
            <dt>Saldo devedor após a compensação</dt>
            <dd>{dinheiro(dados.plano.dividaAposCentavos)}</dd>
          </dl>
          <form key={dados.fonteHash} onSubmit={aplicar}>
            <fieldset disabled={ocupado || !!pendente}>
              <legend>Confirmação administrativa</legend>
              <label>
                <input type="checkbox" name="encerrar" required /> Aprovo o encerramento definitivo
                das {dados.plano.unidadesAEncerrar} sessões não utilizadas pelo preço original.
              </label>
              <label>
                <input type="checkbox" name="reverter" required /> Confirmo a reversão contábil de{" "}
                {dinheiro(dados.plano.ressarcimentoCentavos)}. Este registro não comprova
                transferência bancária ao paciente.
              </label>
              <button>Encerrar pacote e registrar ressarcimento</button>
            </fieldset>
          </form>
        </>
      )}
    </section>
  );
}
