import { moeda } from "../contratos";
import { metodos, type Conferencia, type Historico } from "./contratos";
export function ValoresLiquidacao({ conferencia: c }: { conferencia: Conferencia }) {
  return (
    <>
      <dl className="rp-valores">
        <div>
          <dt>Créditos disponíveis</dt>
          <dd>{moeda(c.plano.creditosCentavos)}</dd>
        </div>
        <div>
          <dt>Ajustes negativos</dt>
          <dd>{moeda(-c.plano.ajustesNegativosCentavos)}</dd>
        </div>
        <div className="rp-movimento">
          <dt>Saldo líquido</dt>
          <dd>{moeda(c.plano.saldoLiquidoCentavos)}</dd>
        </div>
      </dl>
      <details className="rl-itens" open={c.plano.exigeConfirmacaoCompensacao}>
        <summary>Composição do saldo ({c.plano.itens.length} cobranças)</summary>
        <ul className="rp-historico">
          {c.plano.itens.map((i) => (
            <li key={i.cobrancaId}>
              <h3>Cobrança {i.cobrancaId.slice(0, 8)}</h3>
              <p>
                {i.origem === "mensalidade"
                  ? "Mensalidade"
                  : i.origem === "pacote"
                    ? "Pacote de sessões"
                    : "Sessão avulsa"}{" "}
                · Apuração {i.versaoApuracao}
              </p>
              <dl>
                <div>
                  <dt>Direito atual</dt>
                  <dd>{moeda(i.direitoCentavos)}</dd>
                </div>
                <div>
                  <dt>Alocado anteriormente</dt>
                  <dd>{moeda(i.alocadoLiquidacoesCentavos)}</dd>
                </div>
                <div>
                  <dt>Saldo da cobrança</dt>
                  <dd>{moeda(i.saldoCentavos)}</dd>
                </div>
              </dl>
            </li>
          ))}
        </ul>
      </details>
    </>
  );
}
export function HistoricoLiquidacoes({
  historico: h,
  fuso,
}: {
  historico: Historico;
  fuso: string;
}) {
  return (
    <>
      <p>
        Horários da clínica: {fuso}. O histórico preserva os valores registrados e as compensações.
      </p>
      {!h.itens.length && <p>Nenhuma liquidação registrada para este profissional.</p>}
      <ol className="rp-historico">
        {h.itens.map((l) => (
          <li key={l.id}>
            <h3 id={`liquidacao-${l.id}`} tabIndex={-1}>
              Liquidação {l.versao}
            </h3>
            <p>Registrada em {new Date(l.criadoEm).toLocaleString("pt-BR", { timeZone: fuso })}</p>
            <dl>
              <div>
                <dt>Créditos</dt>
                <dd>{moeda(l.creditosCentavos)}</dd>
              </div>
              <div>
                <dt>Ajustes</dt>
                <dd>{moeda(-l.ajustesNegativosCentavos)}</dd>
              </div>
              <div>
                <dt>Desembolso</dt>
                <dd>{moeda(l.valorCentavos)}</dd>
              </div>
            </dl>
            <p>Referência de conferência: {l.referenciaConferencia}</p>
            {l.motivoCompensacao && <p>Motivo da compensação: {l.motivoCompensacao}</p>}
            {l.metodo && l.liquidadoEm ? (
              <p>
                {metodos[l.metodo as keyof typeof metodos] ?? l.metodo} ·{" "}
                {new Date(l.liquidadoEm).toLocaleString("pt-BR", { timeZone: fuso })} · Despesa
                vinculada {l.despesaId?.slice(0, 8)}
              </p>
            ) : (
              <p>Compensação sem desembolso. Nenhuma despesa gerada.</p>
            )}
          </li>
        ))}
      </ol>
    </>
  );
}
