"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { signOut } from "next-auth/react";
export function Sair() {
  const router = useRouter();
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState("");
  async function sair() {
    setEnviando(true);
    setErro("");
    try {
      // O cliente v4 não testa response.ok no signOut; conferir o JSON devolvido pelo servidor.
      const resposta = await signOut({ redirect: false, callbackUrl: "/login" });
      if (!resposta?.url || new URL(resposta.url, window.location.origin).pathname !== "/login")
        throw new Error("Falha ao sair");
      router.replace("/login");
      router.refresh();
    } catch {
      setErro("Não foi possível encerrar a sessão. Tente novamente.");
      setEnviando(false);
    }
  }
  return (
    <div>
      <p role="alert" className="erro-acesso">
        {erro}
      </p>
      <button className="botao-acesso" onClick={sair} disabled={enviando}>
        {enviando ? "Saindo…" : "Sair da conta"}
      </button>
    </div>
  );
}
