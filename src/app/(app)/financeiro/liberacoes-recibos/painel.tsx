"use client";
import { useRef, useState, type FormEvent } from "react";
import { mutacaoJson, FalhaRequisicao } from "@/shared/http/cliente";
import {
  comandoSchema,
  type ComandoLiberacao,
  type EventoLiberacao,
  type projetarCiclo,
} from "@/modules/financeiro/domain/liberacoes-recibos/ciclo";
type Relatorio = ReturnType<typeof projetarCiclo> & { historico: EventoLiberacao[] };
const endpoint = "/api/financeiro/liberacoes-recibos";
export function PainelLiberacoes({ usuarioId }: { usuarioId: string }) {
  const [id, setId] = useState("");
  const [relatorio, setRelatorio] = useState<Relatorio | null>(null);
  const [mensagem, setMensagem] = useState("");
  const [falhou, setFalhou] = useState(false);
  const [etapaMensagem, setEtapaMensagem] = useState<"preparo" | "consulta">("preparo");
  const [ocupado, setOcupado] = useState(false);
  const [pendente, setPendente] = useState<ComandoLiberacao | null>(null);
  const trava = useRef(false);
  async function consultar(propostaId = id) {
    const r = await fetch(
      `${endpoint}?${new URLSearchParams({ expectedUserId: usuarioId, propostaId })}`,
      { cache: "no-store" },
    );
    const dados = await r.json();
    if (!r.ok) throw new Error(dados.erro);
    setRelatorio(dados);
  }
  async function enviar(comando: ComandoLiberacao) {
    if (trava.current) return;
    trava.current = true;
    setOcupado(true);
    setMensagem("");
    setFalhou(false);
    setEtapaMensagem(comando.acao === "preparar" ? "preparo" : "consulta");
    setPendente(comando);
    try {
      await mutacaoJson(endpoint, "POST", { expectedUserId: usuarioId, comando });
      setId(comando.propostaId);
      setPendente(null);
      await consultar(comando.propostaId);
      setMensagem("Registro preservado. Emissão definitiva continua bloqueada.");
    } catch (e) {
      setFalhou(true);
      if (e instanceof FalhaRequisicao && e.status < 500) setPendente(null);
      setMensagem(e instanceof Error ? e.message : "Falha temporária. Reenvie o mesmo pedido.");
    } finally {
      trava.current = false;
      setOcupado(false);
    }
  }
  function preparar(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setEtapaMensagem("preparo");
    const f = new FormData(e.currentTarget);
    const comando = comandoSchema.safeParse({
      acao: "preparar",
      chavePedido: crypto.randomUUID(),
      propostaId: crypto.randomUUID(),
      proposta: {
        modeloId: f.get("modeloId"),
        versaoModelo: Number(f.get("versaoModelo")),
        formatoOriginal: Number(f.get("formatoOriginal")),
        versaoRenderizador: Number(f.get("versaoRenderizador")),
        fonte: "pagamento_alocado",
        finalidade: "proposta_documental",
        contratoProposto: { referencia: f.get("referencia"), sha256: f.get("sha256") },
      },
    });
    if (!comando.success) {
      setFalhou(true);
      setMensagem(
        "Confira a versão, referência privada e hash SHA-256 de 64 caracteres minúsculos.",
      );
      return;
    }
    void enviar(comando.data);
  }
  function registrar(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setEtapaMensagem("consulta");
    if (!relatorio) return;
    const f = new FormData(e.currentTarget);
    const acao = String(f.get("acao"));
    const extra =
      acao === "evidencia"
        ? { decisao: f.get("decisao") }
        : acao === "revisar"
          ? { resultado: f.get("resultado") }
          : acao === "vigencia"
            ? { inicio: f.get("inicio"), fim: f.get("fim") }
            : {};
    const evidencia = ["evidencia", "revisar", "revogar"].includes(acao)
      ? { evidencia: { referencia: f.get("referencia"), sha256: f.get("sha256") } }
      : {};
    const c = comandoSchema.safeParse({
      acao,
      propostaId: id,
      chavePedido: crypto.randomUUID(),
      sequenciaEsperada: relatorio.sequencia,
      ...extra,
      ...evidencia,
    });
    if (!c.success) {
      setFalhou(true);
      setMensagem("Confira os campos. Vigência exige instantes UTC ISO completos, com Z.");
      return;
    }
    void enviar(c.data);
  }
  const bloqueado = ocupado || !!pendente;
  const referencia = (
    <>
      <label>
        Referência privada (privado:identificador)
        <input name="referencia" maxLength={128} required pattern="privado:[A-Za-z0-9_-]+" />
      </label>
      <label>
        Hash SHA-256 do arquivo privado
        <input name="sha256" required minLength={64} maxLength={64} pattern="[a-f0-9]{64}" />
      </label>
    </>
  );
  const feedback = mensagem && (
    <p role={falhou ? "alert" : "status"} className={falhou ? undefined : "operacao-sucesso"}>
      {mensagem}
    </p>
  );
  const retentativa = pendente && (
    <aside>
      <p>
        Pedido preservado: {pendente.chavePedido}. Se o resultado for incerto, reenvie o mesmo
        pedido.
      </p>
      <button disabled={ocupado} onClick={() => void enviar(pendente)}>
        Reenviar pedido preservado
      </button>
    </aside>
  );
  return (
    <div className="fluxo-liberacoes" aria-busy={ocupado}>
      <section aria-labelledby="preparo">
        <h2 id="preparo">1. Preparar proposta documental</h2>
        <p>
          Somente metadados. Guarde os arquivos no repositório privado. A referência e o hash não
          comprovam aprovação humana.
        </p>
        <form onSubmit={preparar}>
          <fieldset disabled={bloqueado}>
            <legend>Identidade imutável da versão</legend>
            <label>
              Identificador do modelo proposto
              <input name="modeloId" required maxLength={100} pattern="[a-z0-9][a-z0-9._-]*" />
            </label>
            <label>
              Versão do modelo
              <input name="versaoModelo" type="number" min={1} max={100000} required />
            </label>
            <label>
              Formato do original
              <input name="formatoOriginal" type="number" min={1} max={100000} required />
            </label>
            <label>
              Versão do renderizador
              <input name="versaoRenderizador" type="number" min={1} max={100000} required />
            </label>
            {referencia}
            <button type="submit">Preparar revisão</button>
          </fieldset>
        </form>
        {etapaMensagem === "preparo" && (
          <>
            {feedback}
            {retentativa}
          </>
        )}
      </section>
      <section aria-labelledby="consulta">
        <h2 id="consulta">2. Consultar proposta e impeditivos</h2>
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (trava.current) return;
            trava.current = true;
            setOcupado(true);
            setRelatorio(null);
            setEtapaMensagem("consulta");
            setMensagem("");
            setFalhou(false);
            try {
              await consultar();
              setMensagem("");
              setFalhou(false);
            } catch (e) {
              setFalhou(true);
              setMensagem(e instanceof Error ? e.message : "Consulta indisponível.");
            } finally {
              trava.current = false;
              setOcupado(false);
            }
          }}
        >
          <label>
            UUID da proposta
            <input
              value={id}
              onChange={(e) => {
                setId(e.target.value);
                setRelatorio(null);
              }}
              disabled={bloqueado}
              required
            />
          </label>
          <button disabled={bloqueado}>Consultar proposta</button>
        </form>
        {!relatorio && etapaMensagem === "consulta" && (
          <>
            {feedback}
            {retentativa}
          </>
        )}
        {!relatorio && <p>Consulte uma proposta para ver a revisão e o histórico.</p>}
        {relatorio && (
          <>
            <p>
              <strong>Liberação: pendente</strong> · Cadastro: {relatorio.estadoTecnico} · Revisão{" "}
              {relatorio.sequencia}
            </p>
            <p>
              {relatorio.proposta?.modeloId} · versão {relatorio.proposta?.versaoModelo} · fonte{" "}
              {relatorio.proposta?.fonte}
            </p>
            <p>
              Vigência técnica atual: {relatorio.vigenteTecnicamente ? "sim" : "não"}. Cobertura
              fiscal: não. Emissão autorizada: não.
            </p>
            <ul>
              {relatorio.impeditivos.map((v) => (
                <li key={v}>{v}</li>
              ))}
            </ul>
            <form onSubmit={registrar}>
              <fieldset disabled={bloqueado}>
                <legend>Registrar evento de revisão</legend>
                <label>
                  Ação
                  <select name="acao">
                    <option value="analisar">Iniciar análise</option>
                    <option value="evidencia">Referenciar evidência</option>
                    <option value="revisar">Revisar cadastro técnico</option>
                    <option value="vigencia">Definir vigência técnica</option>
                    <option value="revogar">Revogar</option>
                  </select>
                </label>
                <label>
                  Decisão da evidência
                  <select name="decisao">
                    <option>D15</option>
                    <option>D16</option>
                  </select>
                </label>
                <label>
                  Resultado técnico
                  <select name="resultado">
                    <option value="aprovado_tecnicamente">
                      Aprovado tecnicamente (sem autorização documental)
                    </option>
                    <option value="rejeitado">Rejeitado</option>
                  </select>
                </label>
                <p>
                  Referência/hash exigidos para evidência, revisão e revogação. Para vigência,
                  informe início e fim UTC.
                </p>
                <label>
                  Referência privada
                  <input name="referencia" maxLength={128} />
                </label>
                <label>
                  SHA-256
                  <input name="sha256" maxLength={64} />
                </label>
                <label>
                  Início UTC
                  <input name="inicio" placeholder="2026-11-13T12:00:00Z" />
                </label>
                <label>
                  Fim UTC
                  <input name="fim" placeholder="2026-12-13T12:00:00Z" />
                </label>
                <button>Registrar evento técnico</button>
              </fieldset>
            </form>
            {etapaMensagem === "consulta" && (
              <>
                {feedback}
                {retentativa}
              </>
            )}
            <h3>Histórico imutável</h3>
            <ol>
              {relatorio.historico.map((h) => (
                <li key={h.id}>
                  Revisão {h.sequencia} · {h.comando.acao} · {String(h.criadoEm)} · administrador{" "}
                  {h.atorId}
                  {"evidencia" in h.comando && (
                    <p>
                      {h.comando.evidencia.referencia} · SHA-256 {h.comando.evidencia.sha256}
                    </p>
                  )}
                </li>
              ))}
            </ol>
          </>
        )}
      </section>
    </div>
  );
}
