import Link from "next/link";
export default function NaoEncontrado() {
  return (
    <main id="conteudo" tabIndex={-1}>
      <h1>Conferência não disponível</h1>
      <p>Confira seu acesso administrativo e o contrato selecionado.</p>
      <Link href="/acesso">Voltar à minha conta</Link>
    </main>
  );
}
