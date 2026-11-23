import { Icone } from "@/shared/ui/icones";
import { FormularioLogin } from "./formulario";
import "./acesso.css";
import "./login.css";

export const metadata = {
  title: "Entrar | AM Saúde Integrada",
  robots: { index: false, follow: false },
};

export default function Login() {
  return (
    <div className="login-pagina">
      <section className="login-institucional" aria-labelledby="login-titulo-institucional">
        <div className="login-marca">
          <span className="login-marca-simbolo" aria-hidden="true">
            am
          </span>
          <span className="login-marca-texto">
            AM Saúde Integrada
            <small>Psicologia &amp; Fisioterapia</small>
          </span>
        </div>

        <div className="login-institucional-conteudo">
          <p className="login-sobre-titulo">Acesso da equipe clínica</p>
          <h1 id="login-titulo-institucional">Cuidado que começa com confiança.</h1>
          <p className="login-introducao">Um espaço de trabalho para a equipe da clínica.</p>

          <ul className="login-destaques" aria-label="Recursos disponíveis após o acesso">
            <li>
              <span className="login-destaque-icone">
                <Icone nome="agenda" />
              </span>
              <span>
                <strong>Agenda clínica</strong>
                <small>Atendimentos, sessões e horários em um só lugar.</small>
              </span>
            </li>
            <li>
              <span className="login-destaque-icone">
                <Icone nome="prontuario" />
              </span>
              <span>
                <strong>Prontuário seguro</strong>
                <small>Registros clínicos com acesso restrito e rastreável.</small>
              </span>
            </li>
            <li>
              <span className="login-destaque-icone">
                <Icone nome="financeiro" />
              </span>
              <span>
                <strong>Financeiro integrado</strong>
                <small>Repasses, cobranças e recebimentos com clareza.</small>
              </span>
            </li>
          </ul>
        </div>

        <footer className="login-rodape-institucional">
          <span>Acesso individual e restrito à equipe.</span>
          <a href="https://am-saude-integrada.vercel.app">am-saude-integrada.vercel.app</a>
        </footer>
      </section>

      <main id="conteudo" tabIndex={-1} className="login-area-acesso">
        <div className="login-cartao">
          <div className="login-cabecalho-cartao">
            <p className="login-sobre-titulo">Área restrita</p>
            <h2 id="titulo-login">Entre na clínica</h2>
            <p>Use seu e-mail e sua senha institucionais para continuar.</p>
          </div>

          <FormularioLogin />

          <div className="login-rodape-cartao">
            <Icone nome="cadeado" tamanho={16} />
            <span>
              Suas credenciais são pessoais. Não compartilhe este acesso.
            </span>
          </div>
        </div>

        <p className="login-ajuda">Precisa de acesso? Fale com a administração da clínica.</p>
      </main>
    </div>
  );
}
