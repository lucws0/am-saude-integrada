"use client";
import { useRef, useState, type FormEvent } from "react";
import { z } from "zod";
import { referenciaReciboSchema } from "@/modules/financeiro/domain/recibos/modelo";
import { Botao, Selo } from "@/shared/ui/componentes";
import { FalhaRequisicao, mutacaoJson } from "@/shared/http/cliente";
import { formatarCentavos } from "@/modules/financeiro/domain/precos";
import {
  declararDocumentoReciboSchema,
  type ConferenciaDocumentoRecibo,
  type DeclaracaoDocumentoRecibo,
} from "@/modules/financeiro/domain/recibos/documentos";
import type { InicialRecibos } from "@/modules/financeiro/infrastructure/recibos-pagina";

type ConferenciaComReversoes = ConferenciaDocumentoRecibo & {
  reversoes?: readonly {
    id: string;
    alocacaoId: string;
    cobrancaId: string;
    valorCentavos: number;
    criadoEm: string;
  }[];
};
type Resultado = { documentoId: string; referencia: string; reutilizado: boolean };
const data = (v: string) =>
  new Intl.DateTimeFormat("pt-BR", {
    dateStyle: "short",
    timeStyle: "short",
    timeZone: "America/Maceio",
  }).format(new Date(v));

export function PainelRecibos({ inicial }: { inicial: InicialRecibos }) {
  const [consulta, setConsulta] = useState<ConferenciaComReversoes | null>(null);
  const [revisao, setRevisao] = useState<DeclaracaoDocumentoRecibo | null>(null);
  const [resultado, setResultado] = useState<Resultado | null>(null);
  const [erro, setErro] = useState("");
  const [ocupado, setOcupado] = useState(false);
  const [negado, setNegado] = useState(false);
  const [incerto, setIncerto] = useState(false);
  const [confirmado, setConfirmado] = useState(false);
  const trava = useRef(false);
  const mensagem = useRef<HTMLParagraphElement>(null);
  const tituloRevisao = useRef<HTMLHeadingElement>(null);
  const bloquear = ocupado || negado;
  async function executar(acao: () => Promise<void>) {
    if (trava.current || negado) return;
    trava.current = true;
    setOcupado(true);
    setErro("");
    try {
      await acao();
    } catch (e) {
      setErro(e instanceof Error ? e.message : "Não foi possível concluir a solicitação.");
      if (e instanceof FalhaRequisicao && [401, 403].includes(e.status)) {
        setNegado(true);
        setConsulta(null);
        setRevisao(null);
        setResultado(null);
      }
      requestAnimationFrame(() => mensagem.current?.focus());
    } finally {
      trava.current = false;
      setOcupado(false);
    }
  }
  function consultar(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const identificador = String(new FormData(e.currentTarget).get("referencia") ?? "").trim();
    void executar(async () => {
      const referencia = referenciaReciboSchema.safeParse(identificador);
      const id = z.uuid().safeParse(identificador);
      if (!referencia.success && !id.success)
        throw new Error(
          "Informe uma referência REC existente, como REC-00000001, ou o UUID do recibo.",
        );
      const seletor: Record<string, string> = referencia.success
        ? { referencia: referencia.data }
        : { reciboId: identificador };
      setConsulta(null);
      setRevisao(null);
      setResultado(null);
      setConfirmado(false);
      const resposta = await fetch(
        `/api/financeiro/recibos?${new URLSearchParams({
          ...seletor,
          expectedUserId: inicial.usuarioId,
        })}`,
        { cache: "no-store" },
      );
      const corpo = await resposta.json();
      if (!resposta.ok)
        throw new FalhaRequisicao(
          corpo.erro ?? "Consulta indisponível.",
          resposta.status,
          corpo.codigo,
        );
      setConsulta(corpo);
    });
  }
  function revisar(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!consulta || bloquear || !consulta.podeDeclarar || consulta.reversoes?.length) return;
    const campos = new FormData(e.currentTarget);
    const parte = (nome: string) => ({
      tipo: campos.get(`${nome}-tipo`),
      nome: campos.get(`${nome}-nome`),
      fonte: "declaracao_documental",
      referenciaFonte: campos.get(`${nome}-fonte`),
    });
    const pedido = declararDocumentoReciboSchema.safeParse({
      reciboId: consulta.fonte.origem.reciboId,
      chavePedido: crypto.randomUUID(),
      fonteConferida: consulta.fonteConferida,
      emitente: parte("emitente"),
      pagador: parte("pagador"),
      referenciaValidacaoProposta: campos.get("validacao"),
      confirmarDeclaracaoDeFontes: true,
      alocacoes: consulta.fonte.alocacoes.map((a) => ({
        alocacaoId: a.alocacaoId,
        referenciaFonte: campos.get(`fonte-${a.alocacaoId}`),
        profissionalIds: campos.getAll(`profissionais-${a.alocacaoId}`),
      })),
    });
    if (!pedido.success) {
      setErro("Preencha as declarações de fonte e selecione todos os profissionais vinculados.");
      mensagem.current?.focus();
      return;
    }
    if (
      pedido.data.alocacoes.some(
        (a) =>
          a.profissionalIds.length !==
          consulta.fonte.alocacoes.find((v) => v.alocacaoId === a.alocacaoId)?.profissionais.length,
      )
    ) {
      setErro("Confira e selecione todos os profissionais de cada cobrança.");
      mensagem.current?.focus();
      return;
    }
    setErro("");
    setRevisao(pedido.data);
    setConfirmado(false);
    requestAnimationFrame(() => tituloRevisao.current?.focus());
  }
  function gravar() {
    if (!revisao || !confirmado) return;
    void executar(async () => {
      setIncerto(true);
      try {
        const r = await mutacaoJson<Resultado>("/api/financeiro/recibos", "POST", {
          ...revisao,
          expectedUserId: inicial.usuarioId,
        });
        setResultado(r);
        setIncerto(false);
        setRevisao(null);
      } catch (e) {
        if (e instanceof FalhaRequisicao && e.status < 500) setIncerto(false);
        throw e;
      }
    });
  }
  const documentoId = resultado?.documentoId ?? consulta?.documento?.id;
  const reciboId = consulta?.fonte.origem.reciboId;
  return (
    <div className="painel-precos painel-recibos" aria-busy={ocupado}>
      <section aria-labelledby="consultar-recibo">
        <h2 id="consultar-recibo">Consultar recibo existente</h2>
        <p>
          Informe a referência REC exibida nos recebimentos. Você também pode consultar pelo UUID.
        </p>
        <form onSubmit={consultar}>
          <label>
            Referência REC existente
            <input
              name="referencia"
              placeholder="REC-00000001"
              required
              maxLength={36}
              autoComplete="off"
              disabled={bloquear || incerto}
            />
          </label>
          <Botao type="submit" disabled={bloquear || incerto}>
            {ocupado ? "Aguarde…" : "Consultar fontes"}
          </Botao>
        </form>
      </section>
      <p ref={mensagem} tabIndex={-1} role="alert">
        {erro}
      </p>
      {negado && <p>Seu acesso mudou. Acesse sua conta novamente para continuar.</p>}
      {!consulta && !negado && !ocupado && (
        <p>Escolha um recibo para conferir suas fontes administrativas.</p>
      )}
      {consulta && (
        <>
          <section aria-labelledby="fontes-recibo">
            <h2 id="fontes-recibo">{consulta.fonte.origem.referencia} · Fonte administrativa</h2>
            <dl>
              <dt>Pagamento recebido originalmente</dt>
              <dd>
                {formatarCentavos(consulta.fonte.pagamento.valorCentavos)} ·{" "}
                {consulta.fonte.pagamento.metodo} · {data(consulta.fonte.pagamento.recebidoEm)}{" "}
                (America/Maceio)
              </dd>
              {!!consulta.reversoes?.length && (
                <>
                  <dt>Total revertido por alocação</dt>
                  <dd>
                    {formatarCentavos(consulta.reversoes.reduce((s, r) => s + r.valorCentavos, 0))}
                  </dd>
                  <dt>Recebido líquido atual</dt>
                  <dd>
                    {formatarCentavos(
                      consulta.estorno
                        ? 0
                        : consulta.fonte.pagamento.valorCentavos -
                            consulta.reversoes.reduce((s, r) => s + r.valorCentavos, 0),
                    )}
                  </dd>
                </>
              )}
              <dt>Pagamento vinculado</dt>
              <dd>{consulta.fonte.pagamento.id}</dd>
            </dl>
            <ul className="recibos-lista">
              {consulta.fonte.alocacoes.map((a) => (
                <li key={a.alocacaoId}>
                  <strong>
                    {a.beneficiario.nome} · Original: {formatarCentavos(a.valorCentavos)}
                  </strong>
                  <p>Cobrança: {a.cobrancaId}</p>
                  {!!consulta.reversoes?.length && (
                    <p>
                      Revertido nesta alocação:{" "}
                      {formatarCentavos(
                        consulta.reversoes
                          .filter((r) => r.alocacaoId === a.alocacaoId)
                          .reduce((s, r) => s + r.valorCentavos, 0),
                      )}{" "}
                      · Líquido atual desta alocação:{" "}
                      {formatarCentavos(
                        consulta.estorno
                          ? 0
                          : a.valorCentavos -
                              consulta.reversoes
                                .filter((r) => r.alocacaoId === a.alocacaoId)
                                .reduce((s, r) => s + r.valorCentavos, 0),
                      )}
                    </p>
                  )}
                  <p>Profissionais vinculados: {a.profissionais.map((p) => p.nome).join(", ")}</p>
                </li>
              ))}
            </ul>
            <Selo tom={consulta.estorno ? "perigo" : "aviso"}>
              {consulta.estorno
                ? "INVALIDADO POR ESTORNO"
                : consulta.reversoes?.length
                  ? "PRÉVIA INTERNA · REVERSÕES POR ALOCAÇÃO"
                  : "PRÉVIA INTERNA"}
            </Selo>
            {consulta.estorno && (
              <p>
                Pagamento estornado em {data(consulta.estorno.criadoEm)}. A prévia preserva o
                histórico e permanece invalidada.
              </p>
            )}
            {!!consulta.reversoes?.length && (
              <aside aria-label="Parcelas com reversão contábil">
                <p>
                  <strong>Reversões por alocação registradas.</strong> Somente as parcelas abaixo
                  foram afetadas. As demais alocações e o documento original permanecem preservados.
                </p>
                <p>
                  Nova declaração bloqueada após reversão. O download do documento existente inclui
                  um demonstrativo, sem reescrever os valores, bytes ou hashes do original
                  armazenado. Não comprova devolução ou transferência; D-15/D-16 continuam
                  pendentes.
                </p>
                <ul className="recibos-lista">
                  {consulta.reversoes.map((r) => (
                    <li key={r.id}>
                      Alocação {r.alocacaoId} · cobrança {r.cobrancaId} ·{" "}
                      {formatarCentavos(r.valorCentavos)} · {data(r.criadoEm)}
                    </li>
                  ))}
                </ul>
              </aside>
            )}
          </section>
          {consulta.documento && (
            <section aria-labelledby="documento-preservado">
              <h2 id="documento-preservado">Declaração preservada · PRÉVIA INTERNA</h2>
              <p>Registrada em {data(consulta.documento.criadoEm)}.</p>
              <dl>
                {(["emitente", "pagador"] as const).map((parte) => (
                  <div key={parte}>
                    <dt>{parte === "emitente" ? "Emitente declarado" : "Pagador declarado"}</dt>
                    <dd>
                      {consulta.documento!.original[parte].nome} ·{" "}
                      {consulta.documento!.original[parte].tipo}
                      <br />
                      Fonte: {consulta.documento!.original[parte].referenciaFonte}
                    </dd>
                  </div>
                ))}
                <dt>Referência da proposta D-16</dt>
                <dd>{consulta.documento.original.modelo.referenciaValidacaoProposta}</dd>
              </dl>
              <ul className="recibos-lista">
                {consulta.documento.original.alocacoes.map((a) => (
                  <li key={a.alocacaoId}>
                    <strong>
                      {a.beneficiario.nome} · Original: {formatarCentavos(a.valorCentavos)}
                    </strong>
                    <p>Cobrança preservada: {a.cobrancaId}</p>
                    <p>Profissionais declarados: {a.profissionais.map((p) => p.nome).join(", ")}</p>
                    <p>Fonte dos vínculos: {a.fonteProfissionais.referenciaFonte}</p>
                  </li>
                ))}
              </ul>
            </section>
          )}
          {resultado && (
            <p role="status">
              PRÉVIA INTERNA de {resultado.referencia}{" "}
              {resultado.reutilizado ? "recuperada" : "registrada"}.
            </p>
          )}
          {documentoId && reciboId && (
            <p>
              <a
                className="ui-botao ui-botao--primario recibos-download"
                href={`/api/financeiro/recibos/${reciboId}/pdf?${new URLSearchParams({ expectedUserId: inicial.usuarioId })}`}
              >
                Baixar PDF · PRÉVIA INTERNA
                {consulta.estorno
                  ? " · INVALIDADO"
                  : consulta.reversoes?.length
                    ? " · COM DEMONSTRATIVO DE REVERSÕES"
                    : ""}
              </a>
            </p>
          )}
          {!documentoId && !consulta.estorno && inicial.podeCriar && consulta.podeDeclarar && (
            <section aria-labelledby="declaracao-recibo">
              <h2 id="declaracao-recibo">Declarar fontes do documento</h2>
              <p>
                Preencha a identificação comprovada de cada parte. Beneficiário e profissional não
                determinam emitente ou pagador.
              </p>
              <form onSubmit={revisar} hidden={!!revisao}>
                <fieldset disabled={bloquear || incerto}>
                  <div className="recibos-campos">
                    {(["emitente", "pagador"] as const).map((nome) => (
                      <fieldset key={nome}>
                        <legend>{nome === "emitente" ? "Emitente" : "Pagador"}</legend>
                        <label>
                          Tipo
                          <select name={`${nome}-tipo`} required defaultValue="">
                            <option value="" disabled>
                              Selecione
                            </option>
                            <option value="PF">Pessoa física</option>
                            <option value="PJ">Pessoa jurídica</option>
                          </select>
                        </label>
                        <label>
                          Nome declarado
                          <input name={`${nome}-nome`} required maxLength={160} />
                        </label>
                        <label>
                          Referência da fonte documental
                          <input name={`${nome}-fonte`} required maxLength={160} />
                        </label>
                      </fieldset>
                    ))}
                  </div>
                  <label>
                    Referência da proposta em validação (D-16)
                    <input name="validacao" required maxLength={160} />
                  </label>
                  {consulta.fonte.alocacoes.map((a) => (
                    <fieldset key={a.alocacaoId}>
                      <legend>
                        {a.beneficiario.nome} · Original: {formatarCentavos(a.valorCentavos)}
                      </legend>
                      <p>Cobrança {a.cobrancaId}. Selecione os vínculos que você conferiu.</p>
                      {a.profissionais.map((p) => (
                        <label className="recibos-confirmacao" key={p.profissionalId}>
                          <input
                            type="checkbox"
                            name={`profissionais-${a.alocacaoId}`}
                            value={p.profissionalId}
                            required
                          />
                          {p.nome}
                        </label>
                      ))}
                      <label>
                        Referência da conferência desses vínculos
                        <input name={`fonte-${a.alocacaoId}`} required maxLength={160} />
                      </label>
                    </fieldset>
                  ))}
                  <Botao type="submit">Revisar declaração</Botao>
                </fieldset>
              </form>
              {revisao && (
                <div>
                  <h3 ref={tituloRevisao} tabIndex={-1}>
                    Confira os dados que serão preservados
                  </h3>
                  <dl>
                    {(["emitente", "pagador"] as const).map((parte) => (
                      <div key={parte}>
                        <dt>{parte === "emitente" ? "Emitente" : "Pagador"}</dt>
                        <dd>
                          {revisao[parte].nome} · {revisao[parte].tipo}
                          <br />
                          Fonte: {revisao[parte].referenciaFonte}
                        </dd>
                      </div>
                    ))}
                    <dt>Referência D-16</dt>
                    <dd>{revisao.referenciaValidacaoProposta}</dd>
                  </dl>
                  <ul className="recibos-lista">
                    {revisao.alocacoes.map((a) => (
                      <li key={a.alocacaoId}>
                        Cobrança{" "}
                        {
                          consulta.fonte.alocacoes.find((v) => v.alocacaoId === a.alocacaoId)
                            ?.cobrancaId
                        }
                        <p>Fonte dos vínculos: {a.referenciaFonte}</p>
                        <p>
                          {consulta.fonte.alocacoes
                            .find((v) => v.alocacaoId === a.alocacaoId)
                            ?.profissionais.map((p) => p.nome)
                            .join(", ")}
                        </p>
                      </li>
                    ))}
                  </ul>
                  <label className="recibos-confirmacao">
                    <input
                      type="checkbox"
                      checked={confirmado}
                      disabled={bloquear || incerto}
                      onChange={(e) => setConfirmado(e.target.checked)}
                    />
                    Confirmo os dados declarados e os vínculos selecionados. Entendo que esta é uma
                    PRÉVIA INTERNA e que D-16 permanece pendente.
                  </label>
                  {incerto && (
                    <p role="status">
                      A resposta ainda não foi confirmada. Tente novamente com a mesma declaração
                      para recuperar o resultado.
                    </p>
                  )}
                  <div className="acoes-precos">
                    <Botao disabled={bloquear || !confirmado} onClick={gravar}>
                      {ocupado
                        ? "Registrando…"
                        : incerto
                          ? "Recuperar resultado"
                          : "Registrar PRÉVIA INTERNA"}
                    </Botao>
                    <Botao
                      aparencia="secundario"
                      disabled={bloquear || incerto}
                      onClick={() => {
                        setRevisao(null);
                        setConfirmado(false);
                      }}
                    >
                      Revisar campos
                    </Botao>
                  </div>
                </div>
              )}
            </section>
          )}
          {!documentoId && (!inicial.podeCriar || !consulta.podeDeclarar) && (
            <p>
              Somente a administração pode registrar declarações com fontes suficientes. A consulta
              não cria um documento.
            </p>
          )}
        </>
      )}
    </div>
  );
}
