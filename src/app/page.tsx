import Link from "next/link";

export default function Inicio() {
  return (
    <div className="pagina-inicial">
      <header className="cabecalho">
        <span className="marca" aria-hidden="true">
          am
        </span>
        <p className="nome-marca-inicial">
          AM Saúde Integrada
          <small>Psicologia &amp; Fisioterapia</small>
        </p>
      </header>
      <main className="conteudo-inicial">
        <div className="introducao-inicial">
          <p className="especialidades">Acesso da equipe clínica</p>
          <h1 id="conteudo" tabIndex={-1}>
            Cuidado que conecta.
          </h1>
          <p className="apresentacao">
            Um espaço para organizar a rotina da clínica e acompanhar cada pessoa com atenção.
          </p>
        </div>
        <div className="aviso-disponibilidade">
          <p className="chamada-acesso-inicial">Área restrita</p>
          <h2>Entre na clínica</h2>
          <p>Entre com sua conta individual para acessar o espaço da clínica.</p>
          <Link className="link-acesso-inicial" href="/login">
            Acessar com e-mail e senha
          </Link>
        </div>
      </main>
      <footer className="rodape">AM Saúde Integrada · Acesso individual e restrito à equipe</footer>
    </div>
  );
}
