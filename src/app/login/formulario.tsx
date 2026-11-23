"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { signIn } from "next-auth/react";
import { Icone } from "@/shared/ui/icones";

export function FormularioLogin() {
  const router = useRouter();
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState("");
  const erroRef = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (erro) erroRef.current?.focus();
  }, [erro]);
  const [mostrarSenha, setMostrarSenha] = useState(false);

  async function entrar(evento: FormEvent<HTMLFormElement>) {
    evento.preventDefault();
    if (enviando) return;
    const dados = new FormData(evento.currentTarget);
    setEnviando(true);
    setErro("");
    try {
      const resposta = await signIn("credentials", {
        email: dados.get("email"),
        senha: dados.get("senha"),
        codigoMfa: dados.get("codigoMfa") ?? "",
        tipoMfa: dados.get("tipoMfa") ?? "totp",
        redirect: false,
        callbackUrl: "/acesso",
      });
      if (!resposta?.ok || resposta.error) throw new Error("Falha de acesso");
      router.replace("/acesso");
      router.refresh();
    } catch {
      setErro(
        "Não foi possível entrar. Confira o e-mail, a senha e o segundo fator, se ativado, ou tente novamente mais tarde.",
      );
      setEnviando(false);
    }
  }

  return (
    <form method="post" onSubmit={entrar} className="formulario-acesso" aria-busy={enviando}>
      <div className="login-campo">
        <label htmlFor="email">E-mail</label>
        <input
          id="email"
          name="email"
          type="email"
          autoComplete="username"
          required
          maxLength={254}
          autoCapitalize="none"
          spellCheck={false}
          autoFocus
          disabled={enviando}
          aria-describedby={erro ? "erro-login-mensagem" : undefined}
        />
      </div>

      <div className="login-campo">
        <label htmlFor="senha">Senha</label>
        <input
          id="senha"
          name="senha"
          type={mostrarSenha ? "text" : "password"}
          autoComplete="current-password"
          required
          maxLength={128}
          disabled={enviando}
          aria-describedby={erro ? "erro-login-mensagem" : undefined}
        />
        <button
          className="alternar-senha login-alternar-senha"
          type="button"
          aria-pressed={mostrarSenha}
          aria-controls="senha"
          aria-label={mostrarSenha ? "Ocultar senha" : "Mostrar senha"}
          disabled={enviando}
          onClick={() => setMostrarSenha((valor) => !valor)}
        >
          <Icone nome={mostrarSenha ? "olho-fechado" : "olho"} tamanho={16} />
          {mostrarSenha ? "Ocultar senha" : "Mostrar senha"}
        </button>
      </div>

      <details className="login-segundo-fator">
        <summary>Segundo fator, se ativado na sua conta</summary>
        <div className="login-campo">
          <label htmlFor="tipoMfa">Usar</label>
          <select id="tipoMfa" name="tipoMfa" defaultValue="totp" disabled={enviando}>
            <option value="totp">Código do autenticador</option>
            <option value="recuperacao">Código de recuperação</option>
          </select>
        </div>
        <div className="login-campo">
          <label htmlFor="codigoMfa">Código do segundo fator</label>
          <input
            id="codigoMfa"
            name="codigoMfa"
            aria-describedby={erro ? "erro-login-mensagem" : undefined}
            autoComplete="one-time-code"
            maxLength={32}
            spellCheck={false}
            autoCapitalize="none"
            disabled={enviando}
          />
        </div>
      </details>

      {erro && (
        <p
          id="erro-login"
          role="alert"
          aria-label="Erro ao entrar"
          className="erro-acesso login-erro"
          ref={erroRef}
          tabIndex={-1}
        >
          <Icone nome="aviso" tamanho={18} />
          <span id="erro-login-mensagem">{erro}</span>
        </p>
      )}

      <button className="botao-acesso login-botao-entrar" type="submit" disabled={enviando}>
        {enviando ? "Entrando…" : "Entrar na clínica"}
        {!enviando && <Icone nome="seta-direita" tamanho={18} />}
      </button>

      <Link href="/recuperar-acesso" className="link-recuperacao login-recuperacao">
        Esqueci minha senha
      </Link>
      <p className="login-limite-tentativas">
        Após várias tentativas sem sucesso, aguarde alguns minutos antes de tentar novamente.
      </p>
    </form>
  );
}
