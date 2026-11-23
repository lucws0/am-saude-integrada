import { Botao } from "@/shared/ui/componentes";
import { moeda, type Conferencia, type Dados } from "./contratos";
export function ValoresRepasse({ conferencia: c }: { conferencia: Conferencia }) {
  const valores: [string, number | null][] = [
    ["Base elegível", c.base.baseElegivelCentavos],
    ["Recebido líquido", c.base.recebidoCentavos],
    ["Comissão contratada", c.base.apuracao?.comissaoTotalCentavos ?? null],
    ["Direito atual", c.base.apuracao?.direitoRecebidoCentavos ?? null],
    ["Direito da última apuração", c.ultima?.direitoCentavos ?? 0],
    ["Movimento previsto", c.movimentoPrevistoCentavos],
  ];
  return (
    <>
      {!c.ultima && (
        <p className="rp-primeiro">Primeiro registro: a posição anterior considerada é zero.</p>
      )}
      <dl className="rp-valores">
        {valores.map(([rotulo, n]) => (
          <div className={rotulo === "Movimento previsto" ? "rp-movimento" : ""} key={rotulo}>
            <dt>{rotulo}</dt>
            <dd>{n === null ? "A conferir" : moeda(n)}</dd>
          </div>
        ))}
      </dl>
      {(c.movimentoPrevistoCentavos ?? 0) < 0 && (
        <p className="rp-ajuste-negativo">
          Ajuste negativo do direito. A compensação financeira é tratada na liquidação.
        </p>
      )}
    </>
  );
}
export function HistoricoRepasse({
  dados,
  fuso,
  carregarMais,
}: {
  dados: Dados;
  fuso: string;
  carregarMais: () => void;
}) {
  return (
    <section className="rp-bloco" aria-labelledby="historico-repasses">
      <h2 id="historico-repasses" tabIndex={-1}>
        Histórico de apurações
      </h2>
      <p>
        Horários da clínica: {fuso}. Cada registro preserva a posição acumulada e o movimento
        correspondente.
      </p>
      {!dados.historico.itens.length && <p>Nenhuma apuração registrada para esta cobrança.</p>}
      <ol className="rp-historico">
        {dados.historico.itens.map((r) => (
          <li key={r.id}>
            <h3 id={`apuracao-${r.id}`} tabIndex={-1}>
              Apuração {r.versao}
            </h3>
            <p>{new Date(r.criadoEm).toLocaleString("pt-BR", { timeZone: fuso })}</p>
            <dl>
              <div>
                <dt>Recebido</dt>
                <dd>{moeda(r.recebidoCentavos)}</dd>
              </div>
              <div>
                <dt>Direito acumulado</dt>
                <dd>{moeda(r.direitoCentavos)}</dd>
              </div>
              <div>
                <dt>Movimento registrado</dt>
                <dd>{moeda(r.movimentoCentavos)}</dd>
              </div>
            </dl>
          </li>
        ))}
      </ol>
      {dados.historico.proximo && (
        <Botao aparencia="secundario" onClick={carregarMais}>
          Carregar registros anteriores
        </Botao>
      )}
    </section>
  );
}
