"use client";
import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { mutacaoJson } from "@/shared/http/cliente";
export function DefinirSenha() {
  const [token, setToken] = useState("");
  const [fragmentoLido, setFragmentoLido] = useState(false);
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState("");
  const [concluido, setConcluido] = useState(false);
  const [mostrar, setMostrar] = useState(false);
  const erroRef = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (erro || (fragmentoLido && !token && !concluido)) erroRef.current?.focus();
  }, [erro, fragmentoLido, token, concluido]);
  useEffect(() => {
    function carregarFragmento() {
      const valor = new URLSearchParams(window.location.hash.slice(1)).get("token");
      if (valor && /^[A-Za-z0-9_-]{43}$/.test(valor)) setToken(valor);
      if (window.location.hash) window.history.replaceState(null, "", window.location.pathname);
      setFragmentoLido(true);
    }
    carregarFragmento();
  }, []);
  async function enviar(evento: FormEvent<HTMLFormElement>) {
    evento.preventDefault();
    if (enviando) return;
    const dados = new FormData(evento.currentTarget);
    setErro("");
    if (!token) {
      setErro("Abra o link completo recebido por e-mail ou solicite um novo acesso.");
      return;
    }
    if (dados.get("senha") !== dados.get("confirmacao")) {
      setErro("As senhas devem ser iguais.");
      return;
    }
    setEnviando(true);
    try {
      await mutacaoJson("/api/acesso/definir-senha", "POST", {
        token,
        senha: dados.get("senha"),
        confirmacao: dados.get("confirmacao"),
      });
      setConcluido(true);
      setToken("");
    } catch (e) {
      setErro(e instanceof Error ? e.message : "Não foi possível definir a senha.");
    } finally {
      setEnviando(false);
    }
  }
  if (concluido)
    return (
      <div>
        <p role="status" className="sucesso-acesso">
          Senha definida. Entre com sua nova senha.
        </p>
        <Link className="link-acesso-inicial" href="/login">
          Ir para o login
        </Link>
      </div>
    );
  if (!fragmentoLido)
    return (
      <p role="status" className="orientacao-acesso">
        Preparando acesso…
      </p>
    );
  if (!token)
    return (
      <div>
        <p
          role="alert"
          aria-label="Link de acesso necessário"
          className="erro-acesso"
          ref={erroRef}
          tabIndex={-1}
        >
          Abra o link completo recebido por e-mail ou solicite um novo acesso.
        </p>
        <Link href="/recuperar-acesso" className="link-acesso-inicial">
          Solicitar um novo link
        </Link>
      </div>
    );
  return (
    <form method="post" onSubmit={enviar} className="formulario-acesso" aria-busy={enviando}>
      <div>
        <label htmlFor="nova-senha">Nova senha</label>
        <input
          id="nova-senha"
          name="senha"
          type={mostrar ? "text" : "password"}
          minLength={8}
          maxLength={128}
          autoComplete="new-password"
          aria-describedby="ajuda-senha erro-definicao"
          required
        />
        <p id="ajuda-senha" className="orientacao-acesso">
          Use de 8 a 128 caracteres, com ao menos uma letra maiúscula e um símbolo.
        </p>
      </div>
      <div>
        <label htmlFor="confirmacao-senha">Confirme a nova senha</label>
        <input
          id="confirmacao-senha"
          aria-describedby="erro-definicao"
          name="confirmacao"
          type={mostrar ? "text" : "password"}
          minLength={8}
          maxLength={128}
          autoComplete="new-password"
          required
        />
        <button
          type="button"
          className="alternar-senha"
          aria-pressed={mostrar}
          aria-controls="nova-senha confirmacao-senha"
          onClick={() => setMostrar(!mostrar)}
        >
          {mostrar ? "Ocultar senhas" : "Mostrar senhas"}
        </button>
      </div>
      <p
        id="erro-definicao"
        role="alert"
        aria-label="Erro ao definir senha"
        className="erro-acesso"
        ref={erroRef}
        tabIndex={-1}
      >
        {erro}
      </p>
      <button className="botao-acesso" type="submit" disabled={enviando}>
        {enviando ? "Definindo…" : "Definir senha"}
      </button>
      <Link href="/recuperar-acesso" className="link-acesso-inicial">
        Solicitar um novo link
      </Link>
    </form>
  );
}
