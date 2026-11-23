"use client";
import { useState, type FormEvent } from "react";
import { Botao } from "@/shared/ui/componentes";
import { interpretarCentavos } from "@/modules/financeiro/domain/precos";
import { instanteLocal } from "@/modules/agenda/domain/recorrencia/semanal";
import { moeda, dataCivil, metodos, type Dados, type Despesa, type Pedido } from "./contratos";
type Props = { dados: Dados; revisar: (p: Pedido) => Promise<void>; erro: (e: unknown) => void };
function valor(texto: string) {
  try {
    return interpretarCentavos(texto);
  } catch {
    throw new Error(
      "Informe o valor em reais, como 150,00. O limite por operação é R$ 9.999.999,99.",
    );
  }
}
export function FormulariosCaixa({ dados, revisar, erro }: Props) {
  const [saldo, setSaldo] = useState(""),
    [contado, setContado] = useState(""),
    [justificativa, setJustificativa] = useState(""),
    [motivo, setMotivo] = useState(""),
    [decisoes, setDecisoes] = useState<Record<string, boolean>>({}),
    [selecionada, setSelecionada] = useState<Despesa | null>(null),
    [metodo, setMetodo] = useState("dinheiro"),
    [horario, setHorario] = useState("");
  const c = dados.conferencia;
  let esperado: bigint | null = null,
    diferenca: bigint | null = null;
  if (c && c.estornosDinheiro.every((e) => typeof decisoes[e.estornoId] === "boolean")) {
    esperado =
      BigInt(c.esperadoAntesDevolucoesCentavos) -
      c.estornosDinheiro.reduce(
        (s, e) => s + (decisoes[e.estornoId] ? BigInt(e.valorCentavos) : 0n),
        0n,
      );
    try {
      diferenca = BigInt(valor(contado)) - esperado;
    } catch {
      /* A entrada incompleta ainda não tem diferença calculável. */
    }
  }
  function submeter(e: FormEvent<HTMLFormElement>, acao: (form: FormData) => void) {
    e.preventDefault();
    try {
      acao(new FormData(e.currentTarget));
    } catch (falha) {
      erro(falha);
    }
  }
  return (
    <>
      {!c && (
        <section className="caixa-bloco">
          <h2>Abrir caixa</h2>
          <form
            onSubmit={(e) =>
              submeter(e, () => {
                const n = valor(saldo);
                void revisar({
                  recurso: "caixa",
                  corpo: { acao: "abrir", data: dados.dia.data, saldoInicialCentavos: n },
                  titulo: "Abertura do caixa",
                  resumo: [
                    ["Dia", dataCivil(dados.dia.data)],
                    ["Fuso", dados.dia.fusoHorario],
                    ["Saldo inicial", moeda(n)],
                  ],
                });
              })
            }
          >
            <label>
              Saldo inicial em dinheiro (R$)
              <input
                required
                inputMode="decimal"
                value={saldo}
                onChange={(e) => setSaldo(e.target.value)}
                placeholder="0,00"
              />
            </label>
            <Botao type="submit">Revisar abertura</Botao>
          </form>
        </section>
      )}
      {c && (
        <section className="caixa-bloco">
          <details open={!c.fechamento}>
            <summary>
              <h2>{c.fechamento ? "Registrar ajuste de fechamento" : "Conferir e fechar caixa"}</h2>
            </summary>
            <p>Informe o dinheiro contado e declare se cada estorno gerou uma saída física.</p>
            <form
              onSubmit={(e) =>
                submeter(e, () => {
                  if (esperado === null)
                    throw new Error("Informe se houve saída de dinheiro em cada estorno.");
                  const n = valor(contado),
                    d = BigInt(n) - esperado;
                  if (d !== 0n && !justificativa.trim())
                    throw new Error("Justifique a diferença entre o esperado e o contado.");
                  if (c.fechamento && !motivo.trim())
                    throw new Error("Informe o motivo do ajuste.");
                  void revisar({
                    recurso: "caixa",
                    titulo: c.fechamento ? "Ajuste do fechamento" : "Fechamento do caixa",
                    corpo: {
                      acao: c.fechamento ? "ajustar" : "fechar",
                      caixaId: c.caixaId,
                      assinaturaConferida: c.assinaturaConferencia,
                      contadoCentavos: n,
                      motivoDiferenca: justificativa.trim() || null,
                      estornosConferidos: c.estornosDinheiro.map((i) => ({
                        estornoId: i.estornoId,
                        saiuDoCaixa: decisoes[i.estornoId],
                      })),
                      confirmarConferencia: true,
                      ...(c.fechamento
                        ? { ultimoAjusteId: c.ultimoAjusteId, motivoAjuste: motivo.trim() }
                        : {}),
                    },
                    resumo: [
                      ["Dia", dataCivil(c.data)],
                      ["Fuso", c.fusoHorario],
                      ["Saldo esperado", moeda(esperado)],
                      ["Contado", moeda(n)],
                      ["Diferença", moeda(d)],
                      ["Justificativa", justificativa.trim() || "Sem diferença"],
                      ...c.estornosDinheiro.map((i, index): [string, string] => [
                        `Estorno ${index + 1} · ${moeda(i.valorCentavos)}`,
                        decisoes[i.estornoId] ? "Houve saída de dinheiro" : "Sem saída de dinheiro",
                      ]),
                      ...(c.fechamento
                        ? ([
                            ["Motivo do ajuste", motivo.trim()],
                            [
                              "Revisão anterior",
                              c.ajusteAtual
                                ? `Ajuste ${c.ajusteAtual.versao}`
                                : "Fechamento original",
                            ],
                          ] as [string, string][])
                        : []),
                    ],
                  });
                })
              }
            >
              {c.estornosDinheiro.length === 0 && <p>Nenhum estorno em dinheiro neste dia.</p>}
              {c.estornosDinheiro.map((i, index) => (
                <fieldset className="caixa-estorno" key={i.estornoId}>
                  <legend>
                    Estorno {index + 1} · {moeda(i.valorCentavos)}
                  </legend>
                  <p>Motivo registrado: {i.motivo.replaceAll("_", " ")}</p>
                  <label className="caixa-escolha">
                    <input
                      required
                      type="radio"
                      name={`estorno-${i.estornoId}`}
                      checked={decisoes[i.estornoId] === true}
                      onChange={() => setDecisoes({ ...decisoes, [i.estornoId]: true })}
                    />
                    Houve saída de dinheiro
                  </label>
                  <label className="caixa-escolha">
                    <input
                      required
                      type="radio"
                      name={`estorno-${i.estornoId}`}
                      checked={decisoes[i.estornoId] === false}
                      onChange={() => setDecisoes({ ...decisoes, [i.estornoId]: false })}
                    />
                    Sem saída de dinheiro
                  </label>
                </fieldset>
              ))}
              <p className="caixa-esperado">
                Saldo esperado após devoluções:{" "}
                <strong>
                  {esperado === null ? "Declare os estornos para calcular" : moeda(esperado)}
                </strong>
              </p>
              <label>
                Dinheiro contado (R$)
                <input
                  required
                  inputMode="decimal"
                  placeholder="0,00"
                  value={contado}
                  onChange={(e) => setContado(e.target.value)}
                />
              </label>
              <p aria-live="polite">
                Diferença:{" "}
                <strong>{diferenca === null ? "Informe o valor contado" : moeda(diferenca)}</strong>
              </p>
              <label>
                Justificativa da diferença
                <textarea
                  maxLength={500}
                  required={diferenca !== null && diferenca !== 0n}
                  value={justificativa}
                  onChange={(e) => setJustificativa(e.target.value)}
                />
              </label>
              {c.fechamento && (
                <label>
                  Motivo do ajuste
                  <textarea
                    required
                    maxLength={500}
                    value={motivo}
                    onChange={(e) => setMotivo(e.target.value)}
                  />
                </label>
              )}
              <Botao type="submit">{c.fechamento ? "Revisar ajuste" : "Revisar fechamento"}</Botao>
            </form>
          </details>
        </section>
      )}
      <section className="caixa-bloco" aria-labelledby="nova-despesa">
        <h2 id="nova-despesa">Registrar despesa</h2>
        <p>A liquidação integral será registrada depois, com método e data do pagamento.</p>
        <form
          onSubmit={(e) =>
            submeter(e, (f) => {
              const descricao = String(f.get("descricao")).trim(),
                favorecidoNome = String(f.get("favorecido")).trim(),
                vencimento = String(f.get("vencimento")),
                n = valor(String(f.get("valor")));
              if (!descricao || !favorecidoNome || n === 0)
                throw new Error("Preencha descrição, favorecido e valor positivo.");
              void revisar({
                recurso: "despesas",
                corpo: { acao: "criar", descricao, favorecidoNome, vencimento, valorCentavos: n },
                titulo: "Registro de despesa",
                resumo: [
                  ["Descrição", descricao],
                  ["Favorecido", favorecidoNome],
                  ["Vencimento", dataCivil(vencimento)],
                  ["Valor", moeda(n)],
                ],
              });
            })
          }
        >
          <div className="caixa-campos">
            <label>
              Descrição da despesa
              <input name="descricao" required maxLength={160} />
            </label>
            <label>
              Favorecido
              <input name="favorecido" required maxLength={150} />
            </label>
            <label>
              Valor da despesa (R$)
              <input name="valor" required inputMode="decimal" placeholder="0,00" />
            </label>
            <label>
              Vencimento
              <input name="vencimento" required type="date" />
            </label>
          </div>
          <Botao type="submit">Revisar despesa</Botao>
        </form>
      </section>
      <section className="caixa-bloco" aria-labelledby="lista-despesas">
        <h2 id="lista-despesas">Contas a pagar</h2>
        <p>Despesas de todos os dias, ordenadas pelas mais recentes.</p>
        {!dados.despesas.itens.length && (
          <p>Nenhuma despesa registrada. Use o formulário acima para cadastrar a primeira conta.</p>
        )}
        <ul className="caixa-lista">
          {dados.despesas.itens.map((d) => (
            <li key={d.id}>
              <div>
                <h3>{d.descricao}</h3>
                <p>
                  {d.favorecidoNome} · Vence em {dataCivil(d.vencimento)}
                </p>
                <strong>{moeda(d.valorCentavos)}</strong>
                <p>
                  {d.liquidacao
                    ? `Liquidada por ${metodos[d.liquidacao.metodo as keyof typeof metodos]} · ${new Date(d.liquidacao.liquidadoEm).toLocaleString("pt-BR", { timeZone: dados.recebimentos.fusoHorario })}`
                    : "Em aberto"}
                </p>
              </div>
              {!d.liquidacao && (
                <Botao
                  aparencia="secundario"
                  aria-label={`Liquidar ${d.descricao}`}
                  onClick={() => {
                    setSelecionada(d);
                    setHorario("");
                  }}
                >
                  Liquidar
                </Botao>
              )}
            </li>
          ))}
        </ul>
        {selecionada && (
          <form
            className="caixa-liquidacao"
            aria-label="Liquidar despesa"
            onSubmit={(e) =>
              submeter(e, () => {
                if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(horario))
                  throw new Error("Informe data e horário da liquidação.");
                let liquidadoEm: string;
                try {
                  liquidadoEm = instanteLocal(
                    horario.slice(0, 10),
                    horario.slice(11),
                    dados.recebimentos.fusoHorario,
                  ).toISOString();
                } catch {
                  throw new Error(
                    "Horário inexistente ou ambíguo no fuso da clínica. Escolha outro horário.",
                  );
                }
                void revisar({
                  recurso: "despesas",
                  titulo: "Liquidação de despesa",
                  corpo: { acao: "liquidar", despesaId: selecionada.id, metodo, liquidadoEm },
                  resumo: [
                    ["Descrição", selecionada.descricao],
                    ["Favorecido", selecionada.favorecidoNome],
                    ["Valor integral", moeda(selecionada.valorCentavos)],
                    ["Método", metodos[metodo as keyof typeof metodos]],
                    [
                      "Data e hora",
                      `${dataCivil(horario.slice(0, 10))} às ${horario.slice(11)} · ${dados.recebimentos.fusoHorario}`,
                    ],
                  ],
                });
              })
            }
          >
            <h3>Liquidar: {selecionada.descricao}</h3>
            <p>
              Valor integral: <strong>{moeda(selecionada.valorCentavos)}</strong>
            </p>
            <label>
              Método da liquidação
              <select value={metodo} onChange={(e) => setMetodo(e.target.value)}>
                {(["dinheiro", "pix", "cartao", "transferencia", "boleto"] as const).map((m) => (
                  <option key={m} value={m}>
                    {metodos[m]}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Data e hora da liquidação
              <input
                required
                type="datetime-local"
                value={horario}
                onChange={(e) => setHorario(e.target.value)}
              />
            </label>
            <p>
              Horário da clínica: {dados.recebimentos.fusoHorario}. A data em dinheiro define o dia
              da saída no caixa.
            </p>
            <div className="caixa-acoes">
              <Botao type="submit">Revisar liquidação</Botao>
              <Botao aparencia="secundario" onClick={() => setSelecionada(null)}>
                Cancelar liquidação
              </Botao>
            </div>
          </form>
        )}
      </section>
    </>
  );
}
