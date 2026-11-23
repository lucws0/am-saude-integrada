import Link from "next/link";
export default function NaoEncontrado() {
  return (
    <main className="grade-acesso">
      <h1>Conferência não disponível</h1>
      <p>Este registro ou acesso não está disponível para sua conta.</p>
      <Link href="/acesso">Voltar à minha conta</Link>
    </main>
  );
}
