import Link from "next/link";

export default function Inicio() {
  return (
    <div className="pagina-inicial">
      <header className="cabecalho">
        <span className="marca" aria-hidden="true">
          AM
        </span>
        <p>
          <span className="sr-only">AM </span>Saúde Integrada
        </p>
      </header>
      <main className="conteudo-inicial">
        <p className="especialidades">Psicologia e fisioterapia</p>
        <h1 id="conteudo" tabIndex={-1}>
          Cuidado que conecta.
        </h1>
        <p className="apresentacao">
          Um espaço para organizar a rotina da clínica e acompanhar cada pessoa com atenção.
        </p>
        <div className="aviso-disponibilidade">
          <h2>Acesso da equipe</h2>
          <p>Entre com sua conta individual para acessar o espaço da clínica.</p>
          <Link className="link-acesso-inicial" href="/login">
            Entrar na clínica <span aria-hidden="true">→</span>
          </Link>
        </div>
      </main>
      <footer className="rodape">AM Saúde Integrada · Gestão da clínica</footer>
    </div>
  );
}
