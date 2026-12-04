"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { signOut } from "next-auth/react";
import { Icone } from "@/shared/ui/icones";
import { useNotificacoes } from "@/shared/ui/notificacoes/Notificacoes";

type Props = { className?: string };

export function Sair({ className = "botao-acesso" }: Props) {
  const router = useRouter();
  const { notificar } = useNotificacoes();
  const [enviando, setEnviando] = useState(false);

  async function sair() {
    setEnviando(true);
    try {
      // O cliente v4 não testa response.ok no signOut; conferir o JSON devolvido pelo servidor.
      const resposta = await signOut({ redirect: false, callbackUrl: "/login" });
      if (!resposta?.url || new URL(resposta.url, window.location.origin).pathname !== "/login")
        throw new Error("Falha ao sair");
      router.replace("/login");
      router.refresh();
    } catch {
      notificar("Não foi possível encerrar a sessão. Tente novamente.", "erro");
      setEnviando(false);
    }
  }

  return (
    <div className="shell-sair-area">
      <button
        className={className}
        onClick={sair}
        disabled={enviando}
        type="button"
        aria-label={enviando ? "Saindo…" : "Sair da conta"}
      >
        <Icone nome="sair" tamanho={18} />
        {enviando ? "Saindo…" : "Sair da conta"}
      </button>
    </div>
  );
}
