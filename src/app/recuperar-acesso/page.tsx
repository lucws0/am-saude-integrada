import { PaginaAcesso } from "@/shared/ui/pagina-acesso";
import { RecuperarAcesso } from "./formulario";
import "../login/acesso.css";
export const metadata = {
  title: "Recuperar acesso | AM Saúde Integrada",
  referrer: "no-referrer" as const,
};
export default function Recuperar() {
  return (
    <PaginaAcesso>
      <p className="especialidades">Acesso da equipe</p>
      <h1 className="titulo-recuperacao">Recuperar acesso</h1>
      <p className="orientacao-acesso">
        Informe seu e-mail para solicitar um link de definição de senha.
      </p>
      <RecuperarAcesso />
      <p className="ajuda-acesso">
        O link vale por 30 minutos e pode ser usado uma vez. Se não encontrar a mensagem, confira
        também a pasta de spam.
      </p>
    </PaginaAcesso>
  );
}
