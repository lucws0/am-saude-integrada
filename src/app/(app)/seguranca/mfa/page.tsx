import Link from "next/link";
import { exigirIdentidade } from "@/shared/auth/pagina";
import { prepararPaginaMfa } from "@/modules/identidade/infrastructure/mfa/pagina";
import CadastroMfa from "./cadastro";
import styles from "./mfa.module.css";
export const dynamic = "force-dynamic";
export const metadata = {
  title: "Autenticação em duas etapas | AM Saúde Integrada",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};
export default async function PaginaMfa() {
  const identidade = await exigirIdentidade();
  const { liberado, ativo } = await prepararPaginaMfa(identidade);
  return (
    <main id="conteudo" tabIndex={-1} className={styles.pagina}>
      <Link className={styles.voltar} href="/acesso">
        Voltar ao acesso
      </Link>
      <header className={styles.cabecalho}>
        <p className="especialidades">Segurança da sua conta · {identidade.nome}</p>
        <h1>Autenticação em duas etapas</h1>
        <p>Adicione um aplicativo autenticador à sua conta da AM Saúde Integrada.</p>
      </header>
      {ativo ? (
        <p className={styles.estado} role="status">
          O segundo fator já está ativo na sua conta. Use o autenticador ou um código de recuperação
          ao entrar. Os códigos anteriores não podem ser consultados novamente.
        </p>
      ) : liberado ? (
        <CadastroMfa usuarioId={identidade.id} />
      ) : (
        <p className={styles.estado} role="status">
          O cadastro ainda não está disponível. Aguarde a liberação da integração de segurança.
        </p>
      )}
    </main>
  );
}
