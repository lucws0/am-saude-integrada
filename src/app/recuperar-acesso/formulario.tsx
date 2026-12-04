"use client";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { mutacaoJson } from "@/shared/http/cliente";
export function RecuperarAcesso() {
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState("");
  const [mensagem, setMensagem] = useState("");
  const erroRef = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (erro) erroRef.current?.focus();
  }, [erro]);
  async function enviar(evento: FormEvent<HTMLFormElement>) {
    evento.preventDefault();
    if (enviando) return;
    const dados = new FormData(evento.currentTarget);
    setEnviando(true);
    setErro("");
    setMensagem("");
    try {
      const resposta = await mutacaoJson<{ mensagem: string }>("/api/acesso/recuperar", "POST", {
        email: dados.get("email"),
      });
      setMensagem(resposta.mensagem);
    } catch (e) {
      setErro(e instanceof Error ? e.message : "Não foi possível enviar. Tente novamente.");
    } finally {
      setEnviando(false);
    }
  }
  return (
    <form method="post" onSubmit={enviar} className="formulario-acesso" aria-busy={enviando}>
      <div>
        <label htmlFor="email-recuperacao">E-mail de acesso</label>
        <input
          id="email-recuperacao"
          name="email"
          type="email"
          autoComplete="username"
          autoCapitalize="none"
          maxLength={254}
          required
        />
      </div>
      <p
        role="alert"
        aria-label="Erro de recuperação"
        className="erro-acesso"
        ref={erroRef}
        tabIndex={-1}
      >
        {erro}
      </p>
      <p role="status" className="sucesso-acesso">
        {mensagem}
      </p>
      <button className="botao-acesso" type="submit" disabled={enviando}>
        {enviando ? "Solicitando…" : mensagem ? "Solicitar novamente" : "Enviar instruções"}
      </button>
    </form>
  );
}
