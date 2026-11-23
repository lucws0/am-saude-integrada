"use client";
import { useRef, useState } from "react";
import type { FormEvent } from "react";
import { mutacaoJson, FalhaRequisicao } from "@/shared/http/cliente";
import type { DetalheRessarcimento } from "@/modules/financeiro/application/ressarcimentos-pacotes/servico";
const rota = "/api/financeiro/ressarcimentos-pacotes";
const dinheiro = (n: number) =>
  new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(n / 100);
export function Conferencia({ usuarioId }: { usuarioId: string }) {
  const [pacoteId, setPacoteId] = useState("");
  const [dados, setDados] = useState<DetalheRessarcimento | null>(null);
  const [ocupado, setOcupado] = useState(false),
    [erro, setErro] = useState(""),
    [aviso, setAviso] = useState("");
  const [pendente, setPendente] = useState<Record<string, unknown> | null>(null);
  const trava = useRef(false);
  async function consultar(id: string) {
    const r = await fetch(`${rota}?pacoteId=${encodeURIComponent(id)}`, { cache: "no-store" });
    const d = await r.json();
    if (!r.ok) throw new FalhaRequisicao(d.erro ?? "Consulta indisponível.", r.status);
    setDados(d);
  }
  async function carregar(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (trava.current || pendente) return;
    trava.current = true;
    setOcupado(true);
    setErro("");
    setAviso("");
    setDados(null);
    try {
      await consultar(pacoteId);
    } catch (e) {
      setErro(e instanceof Error ? e.message : "Consulta indisponível.");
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
      await mutacaoJson(rota, "POST", corpo);
      setPendente(null);
      setAviso("Registro preservado. Nenhum dinheiro ou unidade foi devolvido.");
      setDados(null);
      await consultar(String(corpo.pacoteId));
    } catch (e) {
      setErro(
        e instanceof Error ? e.message : "Resposta indisponível. Retente a mesma solicitação.",
      );
      if (e instanceof FalhaRequisicao && e.status < 500) setPendente(null);
      if (e instanceof FalhaRequisicao && [401, 403].includes(e.status)) setDados(null);
    } finally {
      trava.current = false;
      setOcupado(false);
    }
  }
  function solicitar(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!dados || pendente) return;
    const f = new FormData(e.currentTarget);
    void enviar({
      acao: "solicitar",
      usuarioEsperadoId: usuarioId,
      chavePedido: crypto.randomUUID(),
      pacoteId: dados.contrato.id,
      fonteHash: dados.fonteHash,
      versaoAnterior: dados.propostas[0]?.versao ?? 0,
      valorSolicitadoCentavos: Number(f.get("valor")),
      motivo: f.get("motivo"),
      referenciaParecer: f.get("referencia"),
      parecerHash: f.get("parecerHash"),
      condicoes: f.get("condicoes"),
      confirmarSemEfeito: f.get("semEfeito") === "on",
    });
  }
  const ultima = dados?.propostas[0];
  return (
    <>
      <form onSubmit={carregar}>
        <label htmlFor="pacote">Identificador do pacote (UUID)</label>
        <input
          id="pacote"
          value={pacoteId}
          onChange={(e) => setPacoteId(e.target.value)}
          required
          maxLength={36}
          disabled={ocupado || !!pendente}
        />
        <button disabled={ocupado || !!pendente}>
          {ocupado ? "Aguarde…" : "Conferir contrato e fontes"}
        </button>
      </form>
      {erro && <p role="alert">{erro}</p>}
      {aviso && <p role="status">{aviso}</p>}
      {pendente && (
        <aside>
          <p>
            Solicitação preservada até confirmação. Retente com a mesma chave para recuperar a
            resposta.
          </p>
          <button disabled={ocupado} onClick={() => void enviar(pendente)}>
            Retentar solicitação preservada
          </button>
        </aside>
      )}
      {!dados && !ocupado && (
        <p>Informe o pacote para consultar unidades, recebimentos e repasses.</p>
      )}
      {dados && (
        <>
          <section aria-labelledby="fontes">
            <h2 id="fontes">1. Conferência atual</h2>
            <dl>
              <dt>Pacote</dt>
              <dd>{dados.contrato.id}</dd>
              <dt>Vigência</dt>
              <dd>
                {dados.contrato.iniciaEm} a {dados.contrato.validadeAte ?? "sem término declarado"}
              </dd>
              <dt>Unidades contratadas / consumidas / reservadas / livres</dt>
              <dd>
                {dados.contrato.quantidade} / {dados.unidades.consumidas} /{" "}
                {dados.unidades.reservadas} / {dados.unidades.livres}
              </dd>
              <dt>Histórico de consumo</dt>
              <dd>
                {dados.unidades.historicoConsumo
                  ? "Sim, inclusive devoluções de unidade preservadas"
                  : "Não"}
              </dd>
              <dt>Líquido da venda / recebido não estornado</dt>
              <dd>
                {dinheiro(dados.venda.liquidoCentavos)} /{" "}
                {dinheiro(dados.recebidoNaoEstornadoCentavos)}
              </dd>
              <dt>Teto externo de conferência</dt>
              <dd>{dinheiro(dados.limites.tetoExternoCentavos)}</dd>
              <dt>Valor executável agora</dt>
              <dd>{dinheiro(dados.limites.tetoExecutavelCentavos)} · bloqueado</dd>
              <dt>Hash das fontes</dt>
              <dd>
                <code>{dados.fonteHash}</code>
              </dd>
            </dl>
            <p>{dados.limites.criterioTeto}</p>
            <p>{dados.limites.distincao}</p>
            <ul>
              {dados.limites.bloqueios.map((b) => (
                <li key={b.codigo}>
                  <strong>{b.categoria}:</strong> {b.motivo}
                </li>
              ))}
            </ul>
            <details>
              <summary>Fontes de recebimento e repasse</summary>
              <ul>
                {dados.recebimentos.map((r) => (
                  <li key={r.sourceId}>
                    Alocação {r.sourceId}: {dinheiro(r.valorCentavos)} ·{" "}
                    {r.estornoId ? "pagamento estornado" : "sem estorno integral registrado"}
                  </li>
                ))}
              </ul>
              {!dados.recebimentos.length && <p>Sem alocação de recebimento.</p>}
              <p>
                Composições: {dados.repasses.composicoes.length} · Apurações:{" "}
                {dados.repasses.apuracoes.length} · Liquidações: {dados.repasses.liquidacoes.length}
              </p>
              <p>
                Disponibilidade para reversão parcial aguarda o protocolo de reversão por alocação.
              </p>
            </details>
          </section>
          <section>
            <h2>2. Solicitar nova versão</h2>
            <p>
              O parecer e seu hash são declarações administrativas. A política comercial permanece
              ausente até validação e integração próprias. Não inclua dados clínicos ou bancários.
            </p>
            <form key={`${dados.fonteHash}-${ultima?.versao ?? 0}`} onSubmit={solicitar}>
              <fieldset disabled={ocupado || !!pendente}>
                <legend>Proposta sem aplicação financeira</legend>
                <label htmlFor="valor">Valor solicitado, em centavos inteiros</label>
                <input
                  id="valor"
                  name="valor"
                  type="number"
                  min={0}
                  max={dados.limites.tetoExternoCentavos}
                  step={1}
                  required
                />
                <label htmlFor="motivo">Motivo</label>
                <select id="motivo" name="motivo">
                  <option value="desistencia">Desistência</option>
                  <option value="cancelamento_justificado">Cancelamento justificado</option>
                  <option value="revisao_contratual">Revisão contratual</option>
                </select>
                <label htmlFor="referencia">Referência privada do parecer</label>
                <input id="referencia" name="referencia" required minLength={3} maxLength={160} />
                <label htmlFor="parecerHash">
                  SHA-256 do parecer (64 caracteres hexadecimais minúsculos)
                </label>
                <input
                  id="parecerHash"
                  name="parecerHash"
                  required
                  pattern="[a-f0-9]{64}"
                  maxLength={64}
                />
                <label htmlFor="condicoes">Condições para análise</label>
                <textarea id="condicoes" name="condicoes" required minLength={3} maxLength={1000} />
                <label>
                  <input type="checkbox" name="semEfeito" required />
                  Entendo que este registro não devolve dinheiro nem unidades.
                </label>
                <button>Preservar proposta · versão {(ultima?.versao ?? 0) + 1}</button>
              </fieldset>
            </form>
          </section>
          <section>
            <h2>3. Aprovação explícita da proposta</h2>
            {!ultima ? (
              <p>Nenhuma proposta preservada para este pacote.</p>
            ) : (
              <>
                <p>
                  Versão {ultima.versao} ·{" "}
                  {ultima.estado === "proposta_aprovada"
                    ? "Proposta aprovada, sem aplicação"
                    : "Aguardando aprovação da proposta"}
                  {ultima.fonteObsoleta ? " · fonte obsoleta" : ""}
                </p>
                <p>
                  Referência:{" "}
                  <code>
                    {ultima.id}/v{ultima.versao}
                  </code>
                </p>
                <p>
                  Hash da proposta: <code>{ultima.propostaHash}</code>
                </p>
                <details>
                  <summary>Condições e valores preservados</summary>
                  <dl>
                    <dt>Valor solicitado</dt>
                    <dd>{dinheiro(ultima.resumo.valorSolicitadoCentavos)}</dd>
                    <dt>Motivo</dt>
                    <dd>{ultima.resumo.motivo.replaceAll("_", " ")}</dd>
                    <dt>Referência do parecer declarado</dt>
                    <dd>{ultima.resumo.referenciaParecer}</dd>
                    <dt>Hash do parecer declarado</dt>
                    <dd>
                      <code>{ultima.resumo.parecerHash}</code>
                    </dd>
                    <dt>Condições</dt>
                    <dd>{ultima.resumo.condicoes}</dd>
                  </dl>
                </details>
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (pendente) return;
                    const f = new FormData(e.currentTarget);
                    void enviar({
                      acao: "aprovar",
                      usuarioEsperadoId: usuarioId,
                      chavePedido: crypto.randomUUID(),
                      pacoteId: dados.contrato.id,
                      propostaId: ultima.id,
                      versao: ultima.versao,
                      fonteHash: ultima.fonteHash,
                      propostaHash: ultima.propostaHash,
                      referenciaConferida: f.get("referenciaConferida"),
                      confirmarProposta: f.get("confirmar") === "on",
                      confirmarSemEfeito: f.get("semEfeito") === "on",
                    });
                  }}
                >
                  <fieldset
                    disabled={ocupado || !!pendente || ultima.fonteObsoleta || !!ultima.aprovacaoId}
                  >
                    <legend>Conferência administrativa desta versão</legend>
                    <label htmlFor="referenciaConferida">Transcreva a referência ID/vN acima</label>
                    <input
                      id="referenciaConferida"
                      name="referenciaConferida"
                      required
                      maxLength={160}
                    />
                    <label>
                      <input name="confirmar" type="checkbox" required />
                      Conferi fontes, versão, hash, valores e condições desta proposta.
                    </label>
                    <label>
                      <input name="semEfeito" type="checkbox" required />
                      Aprovo somente a proposta. Aplicação monetária e política comercial continuam
                      bloqueadas.
                    </label>
                    <button>Aprovar proposta conferida</button>
                  </fieldset>
                </form>
              </>
            )}
            <details>
              <summary>Últimas versões preservadas ({dados.propostas.length})</summary>
              <ul>
                {dados.propostas.map((p) => (
                  <li key={p.id}>
                    Versão {p.versao} · {p.id} ·{" "}
                    {p.aprovacaoId ? "proposta aprovada" : "solicitada"} ·{" "}
                    {p.superada ? "superada" : "atual"} ·{" "}
                    {p.fonteObsoleta ? "fonte obsoleta" : "fonte atual"} · sem aplicação
                  </li>
                ))}
              </ul>
              {dados.proximoHistorico && <p>{dados.proximoHistorico}</p>}
            </details>
          </section>
        </>
      )}
    </>
  );
}
