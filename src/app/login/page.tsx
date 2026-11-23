import Link from "next/link";
import { FormularioLogin } from "./formulario";
import "./acesso.css";

export const metadata = {
  title: "Entrar | AM Saúde Integrada",
  robots: { index: false, follow: false },
};
export default function Login() {
  return (
    <div className="pagina-acesso pagina-login">
      <header className="cabecalho">
        <span className="marca" aria-hidden="true">
          am
        </span>
        <p>AM Saúde Integrada</p>
      </header>
      <main id="conteudo" tabIndex={-1} className="grade-acesso">
        <section className="introducao-acesso">
          <p className="especialidades">Psicologia & Fisioterapia</p>
          <h1>
            Cuidado que começa
            <br />
            com confiança.
          </h1>
          <p>Um espaço de trabalho para a equipe da clínica.</p>
          <span className="linha-acesso" aria-hidden="true" />
        </section>
        <section className="painel-acesso" aria-labelledby="titulo-login">
          <p className="especialidades">Acesso da equipe</p>
          <h2 id="titulo-login">Entre na clínica</h2>
          <p className="orientacao-acesso">Use seu e-mail e sua senha de acesso.</p>
          <FormularioLogin />
          <p className="ajuda-acesso">Precisa de acesso? Fale com a administração da clínica.</p>
        </section>
      </main>
      <footer className="rodape">
        <Link href="/">AM Saúde Integrada</Link>
        <span>Acesso individual e restrito à equipe.</span>
      </footer>
    </div>
  );
}
