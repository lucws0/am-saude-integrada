import { PaginaAcesso } from "@/shared/ui/pagina-acesso";
import { DefinirSenha } from "./formulario";
import "../login/acesso.css";
export const metadata = {
  title: "Definir senha | AM Saúde Integrada",
  referrer: "no-referrer" as const,
};
export default function Definir() {
  return (
    <PaginaAcesso>
      <p className="especialidades">Acesso individual</p>
      <h1 className="titulo-recuperacao">Defina sua senha</h1>
      <p className="orientacao-acesso">
        Crie uma senha para concluir seu convite ou recuperar seu acesso.
      </p>
      <DefinirSenha />
    </PaginaAcesso>
  );
}
