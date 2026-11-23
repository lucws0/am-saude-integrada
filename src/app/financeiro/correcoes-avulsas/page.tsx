import Link from "next/link";
import { exigirIdentidade } from "@/shared/auth/pagina";
import { carregarConferenciaAvulsa } from "@/modules/financeiro/infrastructure/correcoes-avulsas-pagina";
import { ConferenciaAvulsa } from "./conferencia";
import "../../login/acesso.css";
import "../../pacientes/pacientes.css";
import "../precos/precos.css";
import "../correcoes-mensais/conferencia.css";
import "./conferencia.css";
export const dynamic = "force-dynamic";
export const metadata = {
  title: "Conferência avulsa | AM Saúde Integrada",
  robots: { index: false, follow: false },
};
export default async function Pagina({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const dados = await carregarConferenciaAvulsa(await exigirIdentidade(), await searchParams);
  return (
    <div className="pagina-acesso pagina-conferencia">
      <header className="cabecalho">
        <span className="marca" aria-hidden="true">
          am
        </span>
        <p>AM Saúde Integrada</p>
        <nav aria-label="Navegação financeira">
          <Link href="/acesso">Minha conta</Link>
          <Link href="/agenda">Agenda</Link>
          <Link href="/financeiro/cobrancas">Cobranças</Link>
        </nav>
      </header>
      <main id="conteudo" tabIndex={-1} className="grade-acesso">
        <div className="conferencia-mensal correcao-avulsa">
          <div>
            <p className="especialidades">Financeiro · Administração</p>
            <h1>Conferência de sessões avulsas</h1>
            <p>Corrija a presença e confira a cobrança em etapas separadas.</p>
          </div>
          {dados.invalido ? (
            <section>
              <h2>Endereço inválido</h2>
              <Link href="/financeiro/correcoes-avulsas">Voltar à conferência</Link>
            </section>
          ) : (
            <>
              {dados.detalhe && (
                <ConferenciaAvulsa
                  key={dados.detalhe.sessao.id}
                  inicial={dados.detalhe}
                  usuarioId={dados.usuarioId}
                />
              )}
              <details className="avulsa-seletor" open={!dados.detalhe}>
                <summary>
                  {dados.detalhe ? "Escolher outra sessão" : "Consultar sessões avulsas"}
                </summary>
                <section aria-labelledby="sessoes-avulsas">
                  <h2 id="sessoes-avulsas">Escolha a sessão</h2>
                  <p>
                    Somente sessões com cobrança avulsa vinculada. A consulta preserva os
                    lançamentos.
                  </p>
                  {!dados.lista.itens.length && (
                    <p>Nenhuma sessão avulsa vinculada nesta página.</p>
                  )}
                  <ul className="conferencia-lista">
                    {dados.lista.itens.map((s) => (
                      <li key={s.id}>
                        <Link
                          prefetch={false}
                          aria-current={s.id === dados.detalhe?.sessao.id ? "true" : undefined}
                          href={`/financeiro/correcoes-avulsas?sessao=${s.id}`}
                        >
                          <strong>{s.pacienteNome}</strong>
                          <span>
                            {s.profissionalNome} ·{" "}
                            {new Intl.DateTimeFormat("pt-BR", {
                              dateStyle: "short",
                              timeStyle: "short",
                              timeZone: dados.lista.fuso,
                            }).format(new Date(s.inicio))}
                          </span>
                          <span>
                            {s.status === "compareceu"
                              ? "Compareceu"
                              : s.status === "faltou"
                                ? "Faltou"
                                : "Cancelado"}{" "}
                            · Conferir sessão e cobrança →
                          </span>
                        </Link>
                      </li>
                    ))}
                  </ul>
                  <div className="conferencia-paginacao">
                    <Link href="/financeiro/correcoes-avulsas">Mais recentes</Link>
                    {dados.lista.proximo && (
                      <Link href={`/financeiro/correcoes-avulsas?depois=${dados.lista.proximo}`}>
                        Sessões anteriores
                      </Link>
                    )}
                  </div>
                </section>
              </details>
            </>
          )}
        </div>
      </main>
      <footer className="rodape">AM Saúde Integrada · Conferência avulsa</footer>
    </div>
  );
}
