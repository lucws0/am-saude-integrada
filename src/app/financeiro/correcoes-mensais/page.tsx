import Link from "next/link";
import { exigirIdentidade } from "@/shared/auth/pagina";
import { carregarConferenciaMensal } from "@/modules/financeiro/infrastructure/correcoes-mensais-pagina";
import { AprovarCorrecaoMensal } from "./aprovacao";
import "../../login/acesso.css";
import "../../pacientes/pacientes.css";
import "../precos/precos.css";
import "./conferencia.css";

export const dynamic = "force-dynamic";
export const metadata = {
  title: "Conferência mensal | AM Saúde Integrada",
  robots: { index: false, follow: false },
};
const rota = "/financeiro/correcoes-mensais";
const url = (q: Record<string, string | undefined>) => {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(q)) if (v) p.set(k, v);
  return `${rota}?${p}`;
};
const dinheiro = (n: number) =>
  new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(n / 100);
const textos: Record<string, string> = {
  compareceu: "Compareceu",
  faltou: "Faltou",
  cancelado: "Cancelado",
  agendado: "Agendado",
  confirmado: "Confirmado",
  remarcado: "Remarcado",
  pendente: "Aprovação pendente de aplicação",
  aplicada: "Aplicada",
  substituida: "Substituída",
  obsoleta: "Versão da sessão alterada",
  autorizador_sem_permissao: "Autorizador sem permissão",
  erro_registro: "Erro de registro",
  cancelamento_justificado: "Cancelamento justificado",
  retirar_cobertura: "Cobertura da sessão retirada",
  restabelecer_cobertura: "Cobertura da sessão restabelecida",
  manter_sem_cobertura: "Sessão mantida sem cobertura",
  em_aberto: "Em aberto",
  parcial: "Parcialmente paga",
  pago: "Paga",
  vencido: "Vencida",
};
const texto = (s: string) => textos[s] ?? s;

export default async function Pagina({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const dados = await carregarConferenciaMensal(await exigirIdentidade(), await searchParams);
  const dataHora = (s: string) =>
    new Intl.DateTimeFormat("pt-BR", {
      dateStyle: "short",
      timeStyle: "short",
      timeZone: dados.invalido ? "America/Maceio" : dados.fuso,
    }).format(new Date(s));
  return (
    <div className="pagina-pacientes pagina-conferencia">
      <header className="cabecalho">
        <span className="marca" aria-hidden="true">
          am
        </span>
        <p>AM Saúde Integrada</p>
        <nav aria-label="Navegação financeira">
          <Link href="/acesso">Minha conta</Link>
          <Link href="/financeiro/mensalidades">Mensalidades</Link>
          <Link href="/financeiro/cobrancas">Cobranças</Link>
        </nav>
      </header>
      <main id="conteudo" tabIndex={-1}>
        <p className="especialidades">Conferência administrativa</p>
        <h1>Correções mensais</h1>
        <p className="intro-pacientes">
          Confira sessões vinculadas à mensalidade, valores e histórico de aprovações.
        </p>
        <div className="painel-precos conferencia-mensal">
          {!dados.invalido && dados.detalhe && (
            <a href="#detalhe">Ir para a conferência da sessão selecionada</a>
          )}
          <aside className="orientacao-precos">
            <strong>Mensalidade preservada</strong>
            <p>
              A correção de presença altera a cobertura da sessão. O valor mensal, os pagamentos e
              os recibos permanecem preservados. Navegar não altera os dados. Aprovar ou aplicar uma
              correção exige conferência e confirmação explícita.
            </p>
          </aside>
          {dados.invalido ? (
            <section>
              <h2>Não foi possível abrir esta conferência</h2>
              <p>O endereço contém filtros inválidos.</p>
              <Link href={rota}>Voltar aos contratos</Link>
            </section>
          ) : (
            <>
              <section aria-labelledby="contratos">
                <h2 id="contratos">1. Escolha o contrato</h2>
                {!dados.lista.itens.length && (
                  <p>
                    Nenhum contrato nesta página.{" "}
                    <Link href="/financeiro/mensalidades">Consultar mensalidades</Link>
                  </p>
                )}
                <ul className="conferencia-lista">
                  {dados.lista.itens.map((c) => (
                    <li key={c.id}>
                      <Link
                        prefetch={false}
                        aria-current={c.id === dados.contrato?.id ? "true" : undefined}
                        href={url({ contrato: c.id })}
                      >
                        <strong>{c.pacienteNome}</strong>
                        {c.id === dados.contrato?.id && <span>Contrato selecionado</span>}
                        <span>
                          {c.profissionalNome} · {c.servicoNome}
                        </span>
                        <span>
                          {dinheiro(c.valorMensalCentavos)} por mês · início{" "}
                          {c.iniciaEm.split("-").reverse().join("/")}
                        </span>
                      </Link>
                    </li>
                  ))}
                </ul>
                <div className="conferencia-paginacao">
                  {dados.parametros.contratosDepois && (
                    <Link href={rota}>Primeira página de contratos</Link>
                  )}
                  {dados.lista.proximo && (
                    <Link href={url({ contratosDepois: dados.lista.proximo })}>
                      Próximos contratos
                    </Link>
                  )}
                </div>
              </section>
              {dados.contrato && (
                <section aria-labelledby="sessoes">
                  <h2 id="sessoes">2. Sessões de {dados.contrato.pacienteNome}</h2>
                  <p>
                    {dados.contrato.profissionalNome} · {dados.contrato.servicoNome}
                  </p>
                  <p>Horários em {dados.fuso}. Apenas sessões com vínculo mensal registrado.</p>
                  {!dados.sessoes?.itens.length && <p>Nenhuma sessão vinculada nesta página.</p>}
                  <ul className="conferencia-lista">
                    {dados.sessoes?.itens.map((s) => (
                      <li key={s.id}>
                        <Link
                          prefetch={false}
                          aria-current={s.id === dados.detalhe?.sessao.id ? "true" : undefined}
                          href={url({ contrato: dados.contrato!.id, sessao: s.id })}
                        >
                          <strong>{dataHora(s.inicio)}</strong>
                          {s.id === dados.detalhe?.sessao.id && <span>Sessão selecionada</span>}
                          <span>
                            {texto(s.status)} · competência {s.competencia}
                          </span>
                          <span>Conferir sessão e cobrança →</span>
                        </Link>
                      </li>
                    ))}
                  </ul>
                  <div className="conferencia-paginacao">
                    {dados.parametros.sessoesDepois && (
                      <Link href={url({ contrato: dados.contrato.id })}>
                        Primeira página de sessões
                      </Link>
                    )}
                    {dados.sessoes?.proximo && (
                      <Link
                        href={url({
                          contrato: dados.contrato.id,
                          sessoesDepois: dados.sessoes.proximo,
                        })}
                      >
                        Próximas sessões
                      </Link>
                    )}
                  </div>
                </section>
              )}
              {dados.detalhe && (
                <section aria-labelledby="detalhe" className="conferencia-detalhe">
                  <h2 id="detalhe">3. Conferência da sessão</h2>
                  <p>
                    <strong>{dados.detalhe.pacienteNome}</strong> ·{" "}
                    {dataHora(dados.detalhe.sessao.inicio)}
                  </p>
                  <p>
                    {dados.detalhe.profissionalNome} · {dados.detalhe.servicoNome}
                  </p>
                  <dl className="conferencia-valores">
                    <div>
                      <dt>Situação da sessão</dt>
                      <dd>
                        {texto(dados.detalhe.sessao.status)} · versão {dados.detalhe.sessao.versao}
                      </dd>
                    </div>
                    <div>
                      <dt>Competência mensal</dt>
                      <dd>{dados.detalhe.mensalidade.competencia}</dd>
                    </div>
                    <div>
                      <dt>Valor da mensalidade</dt>
                      <dd>{dinheiro(dados.detalhe.mensalidade.valorCentavos)}</dd>
                    </div>
                    <div>
                      <dt>Recebido</dt>
                      <dd>{dinheiro(dados.detalhe.mensalidade.recebidoCentavos)}</dd>
                    </div>
                    <div>
                      <dt>Saldo a receber</dt>
                      <dd>{dinheiro(dados.detalhe.mensalidade.saldoCentavos)}</dd>
                    </div>
                    <div>
                      <dt>Situação da cobrança</dt>
                      <dd>{texto(dados.detalhe.mensalidade.estado)}</dd>
                    </div>
                    <div>
                      <dt>Vencimento</dt>
                      <dd>{dados.detalhe.mensalidade.vencimento.split("-").reverse().join("/")}</dd>
                    </div>
                  </dl>
                  <h3>Aprovação da versão atual</h3>
                  <p>
                    {dados.detalhe.aprovacaoAtual
                      ? `${texto(dados.detalhe.aprovacaoAtual.estado)}: ${texto(dados.detalhe.aprovacaoAtual.anterior)} → ${texto(dados.detalhe.aprovacaoAtual.destino)}.`
                      : "Nenhuma aprovação para esta versão da sessão."}
                  </p>
                  {dados.detalhe.aprovacaoAtual?.estado === "pendente" &&
                    !dados.detalhe.aprovacaoAtual.podeAplicar && (
                      <p>
                        A aprovação ainda não pode ser aplicada. Confira o horário da sessão e as
                        regras da agenda.
                      </p>
                    )}
                  {dados.detalhe.ultimaCompensacao && (
                    <p>
                      Última compensação: {texto(dados.detalhe.ultimaCompensacao.efeito)} ·{" "}
                      {dataHora(dados.detalhe.ultimaCompensacao.criadoEm)}.
                    </p>
                  )}
                  <AprovarCorrecaoMensal
                    key={dados.detalhe.sessao.id}
                    inicial={dados.detalhe}
                    usuarioId={dados.usuarioId}
                    fuso={dados.fuso}
                  />
                  <h3>Histórico de aprovações</h3>
                  {!dados.historico?.itens.length && <p>Nenhuma aprovação registrada.</p>}
                  <ol className="conferencia-historico">
                    {dados.historico?.itens.map((a) => (
                      <li key={a.id}>
                        <strong>
                          {texto(a.anterior)} → {texto(a.destino)}
                        </strong>
                        <p>
                          {texto(a.estado)} · versão {a.versaoSessao} · {dataHora(a.criadoEm)}
                        </p>
                        <p>
                          {texto(a.motivo)} · mensalidade{" "}
                          {a.manterMensalidade ? "mantida" : "não confirmada"}
                          {a.substituiId ? " · substitui aprovação anterior" : ""}.
                        </p>
                        {a.compensacao && (
                          <p>
                            {texto(a.compensacao.efeito)} · {dataHora(a.compensacao.criadoEm)}
                          </p>
                        )}
                      </li>
                    ))}
                  </ol>
                  <div className="conferencia-paginacao">
                    {dados.parametros.historicoDepois && (
                      <Link
                        href={url({
                          contrato: dados.contrato!.id,
                          sessao: dados.detalhe.sessao.id,
                        })}
                      >
                        Histórico mais recente
                      </Link>
                    )}
                    {dados.historico?.proximo && (
                      <Link
                        href={url({
                          contrato: dados.contrato!.id,
                          sessao: dados.detalhe.sessao.id,
                          historicoDepois: dados.historico.proximo,
                        })}
                      >
                        Aprovações anteriores
                      </Link>
                    )}
                  </div>
                </section>
              )}
            </>
          )}
        </div>
      </main>
      <footer className="rodape">AM Saúde Integrada · Conferência mensal</footer>
    </div>
  );
}
