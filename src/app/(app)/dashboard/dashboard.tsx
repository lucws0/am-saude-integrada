"use client";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import type { ResultadoDashboard } from "@/modules/relatorios/application/dashboard";
import {
  formatarTotalCentavos,
  periodoDashboardSchema,
} from "@/modules/relatorios/domain/dashboard";

const civil = (d: string) => d.split("-").reverse().join("/");
const taxa = (n: number | null) =>
  n === null
    ? "Sem base para calcular"
    : `${n.toLocaleString("pt-BR", { maximumFractionDigits: 2 })}%`;
const minutos = (segundos: number) =>
  (segundos / 60).toLocaleString("pt-BR", { maximumFractionDigits: 2 });
export function PainelDashboard({
  inicial,
}: {
  inicial: { inicio: string; fim: string; fusoHorario: string; usuarioId: string };
}) {
  const [periodo, setPeriodo] = useState({ inicio: inicial.inicio, fim: inicial.fim });
  const [consulta, setConsulta] = useState({ ...periodo, rodada: 0 });
  const [dados, setDados] = useState<ResultadoDashboard | null>(null);
  const [erro, setErro] = useState("");
  const [erroPeriodo, setErroPeriodo] = useState("");
  const [carregando, setCarregando] = useState(true);
  const [expirada, setExpirada] = useState(false);
  const [bloqueado, setBloqueado] = useState(false);
  const resultados = useRef<HTMLElement>(null);
  useEffect(() => {
    const controle = new AbortController();
    async function carregar() {
      try {
        const query = new URLSearchParams({
          inicio: consulta.inicio,
          fim: consulta.fim,
          expectedUserId: inicial.usuarioId,
        });
        const resposta = await fetch(`/api/relatorios/dashboard?${query}`, {
          signal: controle.signal,
          cache: "no-store",
          credentials: "same-origin",
        });
        if (controle.signal.aborted) return;
        if (!resposta.ok) {
          setDados(null);
          setBloqueado(resposta.status === 401 || resposta.status === 403);
          setExpirada(resposta.status === 401);
          setErro(
            resposta.status === 401
              ? "Sua sessão expirou. Entre novamente para consultar."
              : resposta.status === 403
                ? "Sua conta mudou ou o acesso foi revogado. Reabra os indicadores pela conta atual."
                : resposta.status === 400
                  ? "Confira o período: datas válidas e ordenadas, até 366 dias."
                  : "Não foi possível consultar os indicadores. Tente novamente.",
          );
          setCarregando(false);
          return;
        }
        const resultado: ResultadoDashboard = await resposta.json();
        if (controle.signal.aborted) return;
        setDados(resultado);
        setCarregando(false);
        if (consulta.rodada > 0) resultados.current?.focus();
      } catch {
        if (controle.signal.aborted) return;
        setErro("Não foi possível consultar os indicadores. Confira a conexão e tente novamente.");
        setCarregando(false);
      }
    }
    void carregar();
    return () => controle.abort();
  }, [consulta, inicial.usuarioId]);
  function consultar(valor = periodo) {
    const validacao = periodoDashboardSchema.safeParse(valor);
    if (!validacao.success) {
      setErroPeriodo("Informe datas válidas e ordenadas, em um período de até 366 dias.");
      return;
    }
    setErroPeriodo("");
    setDados(null);
    setErro("");
    setExpirada(false);
    setBloqueado(false);
    setCarregando(true);
    setConsulta((c) => ({ ...validacao.data, rodada: c.rodada + 1 }));
  }
  const financeiro = dados?.financeiro ?? null;
  const financeiroVazio =
    financeiro !== null &&
    (
      ["emitidoCentavos", "canceladoCentavos", "recebidoCentavos", "estornadoCentavos"] as const
    ).every((campo) => BigInt(financeiro[campo]) === 0n);
  return (
    <div className="painel-precos painel-dashboard">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          consultar();
        }}
      >
        <fieldset disabled={carregando || bloqueado} aria-describedby="ajuda-periodo-dashboard">
          <legend>Período da consulta</legend>
          <div className="periodo-dashboard">
            <div>
              <label htmlFor="inicio-dashboard">De</label>
              <input
                id="inicio-dashboard"
                type="date"
                min="1900-01-01"
                max="9998-12-31"
                required
                value={periodo.inicio}
                onChange={(e) => setPeriodo({ ...periodo, inicio: e.target.value })}
              />
            </div>
            <div>
              <label htmlFor="fim-dashboard">Até</label>
              <input
                id="fim-dashboard"
                type="date"
                min="1900-01-01"
                max="9998-12-31"
                required
                value={periodo.fim}
                onChange={(e) => setPeriodo({ ...periodo, fim: e.target.value })}
              />
            </div>
            <button className="primario-precos">Consultar indicadores</button>
          </div>
          <p id="ajuda-periodo-dashboard" className="ajuda-dashboard">
            Datas inclusivas no fuso {inicial.fusoHorario}. Consulte até 366 dias por vez.
          </p>
          {erroPeriodo && <p role="alert">{erroPeriodo}</p>}
        </fieldset>
      </form>
      <section
        ref={resultados}
        tabIndex={-1}
        aria-labelledby="titulo-resultados-dashboard"
        aria-busy={carregando}
      >
        <h2 id="titulo-resultados-dashboard">Resultados da consulta</h2>
        {carregando && <p role="status">Consultando os indicadores…</p>}
        {erro && (
          <div role="alert">
            <p>{erro}</p>
            {expirada ? (
              <Link href="/login">Entrar novamente</Link>
            ) : bloqueado ? (
              <Link href="/acesso">Reabrir pela conta atual</Link>
            ) : (
              <button
                type="button"
                onClick={() => consultar({ inicio: consulta.inicio, fim: consulta.fim })}
              >
                Tentar novamente
              </button>
            )}
          </div>
        )}
        {dados && dados.operacional && dados.operacional.total === 0 && (
          <p role="status" className="vazio-dashboard">
            Nenhuma sessão registrada no período e no escopo autorizado. Os cartões abaixo mostram a
            leitura do período; ajuste as datas ou o escopo.
          </p>
        )}
        {dados && (
          <>
            <p className="referencia-dashboard">
              {civil(dados.inicio)} a {civil(dados.fim)} · {dados.fusoHorario} · Consulta em{" "}
              <time dateTime={dados.geradoEm}>
                {new Intl.DateTimeFormat("pt-BR", {
                  dateStyle: "short",
                  timeStyle: "short",
                  timeZone: dados.fusoHorario,
                }).format(new Date(dados.geradoEm))}
              </time>
            </p>
            <p className="escopo-dashboard">
              {dados.escopo.proprio
                ? "Agenda restrita ao seu profissional e às especialidades autorizadas."
                : dados.escopo.operacional
                  ? "Indicadores operacionais da clínica."
                  : "Indicadores financeiros da clínica."}{" "}
              {dados.escopo.financeiro
                ? "Movimentos financeiros disponíveis pelo seu perfil financeiro."
                : "Valores financeiros não disponíveis para este perfil."}
            </p>
            {dados.operacional && (
              <>
                <h3>Agenda e acompanhamento</h3>
                <dl className="indicadores-dashboard">
                  <div>
                    <dt>Sessões no período</dt>
                    <dd>
                      {dados.operacional.total}
                      <p>Por data de início, incluindo cancelamentos e remarcações.</p>
                    </dd>
                  </div>
                  <div>
                    <dt>Taxa de faltas</dt>
                    <dd>
                      {taxa(dados.operacional.taxaFaltas)}
                      <p>
                        {dados.operacional.faltou} faltas ÷ {dados.operacional.desfechos} sessões
                        com comparecimento ou falta registrados. Pendentes ficam fora da base.
                      </p>
                    </dd>
                  </div>
                  <div>
                    <dt>Ocupação da disponibilidade atual</dt>
                    <dd>
                      {taxa(dados.operacional.ocupacao.percentual)}
                      <p>
                        {minutos(dados.operacional.ocupacao.ocupadosSegundos)} min reservados ÷{" "}
                        {minutos(dados.operacional.ocupacao.disponiveisSegundos)} min disponíveis.
                      </p>
                    </dd>
                  </div>
                  <div>
                    <dt>Pacientes ativos agora</dt>
                    <dd>
                      {dados.operacional.pacientesAtivos}
                      <p>
                        {dados.escopo.proprio
                          ? "Cadastro ativo, vínculo vigente com você e comparecimento com você nos últimos 90 dias."
                          : "Cadastro ativo, vínculo assistencial vigente e comparecimento nos últimos 90 dias."}{" "}
                        A janela vai de hoje menos 89 dias até agora, no fuso da clínica.
                        Canceladas, remarcadas, faltas e sessões futuras não contam; este critério é
                        independente do período consultado.
                      </p>
                    </dd>
                  </div>
                </dl>
                <p className="ajuda-dashboard">
                  Ocupação usa as janelas semanais e exceções atuais de profissionais ativos,
                  desconta bloqueios ativos do profissional ou da clínica e mede a interseção com
                  sessões não canceladas ou remarcadas. Bloqueios só de sala não reduzem capacidade
                  profissional. Alterações de configuração podem mudar a leitura de períodos
                  passados; não há reconstrução histórica.
                </p>
                <h3>Sessões por profissional</h3>
                {!dados.operacional.profissionais.length ? (
                  <p role="status">Nenhuma sessão registrada no período e no escopo autorizado.</p>
                ) : (
                  <ul className="producao-dashboard">
                    {dados.operacional.profissionais.map((p) => (
                      <li key={p.profissionalId}>
                        <h4>{p.nome}</h4>
                        <dl>
                          <div>
                            <dt>Total</dt>
                            <dd>{p.total}</dd>
                          </div>
                          <div>
                            <dt>Compareceu</dt>
                            <dd>{p.compareceu}</dd>
                          </div>
                          <div>
                            <dt>Faltou</dt>
                            <dd>{p.faltou}</dd>
                          </div>
                          <div>
                            <dt>Pendentes</dt>
                            <dd>{p.pendentes}</dd>
                          </div>
                          <div>
                            <dt>Canceladas</dt>
                            <dd>{p.canceladas}</dd>
                          </div>
                          <div>
                            <dt>Remarcadas</dt>
                            <dd>{p.remarcadas}</dd>
                          </div>
                        </dl>
                      </li>
                    ))}
                  </ul>
                )}
              </>
            )}
            {financeiro && (
              <>
                <h3>Faturamento e recebimentos</h3>
                {financeiroVazio && (
                  <p role="status" className="vazio-dashboard">
                    Nenhum movimento financeiro registrado no período.
                  </p>
                )}
                <dl className="indicadores-dashboard">
                  <div>
                    <dt>Faturado líquido no período</dt>
                    <dd>
                      {formatarTotalCentavos(financeiro.faturadoLiquidoCentavos)}
                      <p>
                        Emitido: {formatarTotalCentavos(financeiro.emitidoCentavos)} · Cancelamentos
                        e compensações: {formatarTotalCentavos(financeiro.canceladoCentavos)}
                      </p>
                    </dd>
                  </div>
                  <div>
                    <dt>Recebido líquido no período</dt>
                    <dd>
                      {formatarTotalCentavos(financeiro.recebidoLiquidoCentavos)}
                      <p>
                        Recebido: {formatarTotalCentavos(financeiro.recebidoCentavos)} · Estornado:{" "}
                        {formatarTotalCentavos(financeiro.estornadoCentavos)}
                      </p>
                    </dd>
                  </div>
                </dl>
                <p className="ajuda-dashboard">
                  Faturado considera o valor líquido de cobranças na data de emissão menos
                  cancelamentos na data do cancelamento. Recebido usa a data de recebimento do
                  pagamento menos estornos na data do estorno, como no razão diário. Os dois podem
                  ser negativos e não representam saldo devedor, lucro nem repasse. Não se somam
                  novamente as alocações.
                </p>
              </>
            )}
            <button
              type="button"
              onClick={() => consultar({ inicio: dados.inicio, fim: dados.fim })}
            >
              Atualizar este período
            </button>
          </>
        )}
      </section>
    </div>
  );
}
