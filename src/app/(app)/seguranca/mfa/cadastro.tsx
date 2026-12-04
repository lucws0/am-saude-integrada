"use client";
import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { getCsrfToken } from "next-auth/react";
import styles from "./mfa.module.css";
type Pendente = { segredoBase32: string; comprovante: string; expiraEm: string };
export default function CadastroMfa({ usuarioId }: { usuarioId: string }) {
  const [pendente, setPendente] = useState<Pendente | null>(null);
  const [codigos, setCodigos] = useState<string[] | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [oculto, setOculto] = useState(false);
  const [ativado, setAtivado] = useState(false);
  const [mensagem, setMensagem] = useState("");
  const [sessaoExpirada, setSessaoExpirada] = useState(false);
  const geracao = useRef(0);
  const bloqueado = useRef(false);
  const titulo = useRef<HTMLHeadingElement>(null);
  const aviso = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    const invalidarRespostas = () => {
      geracao.current++;
    };
    const limpar = () => {
      invalidarRespostas();
      setPendente(null);
      setCodigos(null);
      setMensagem(
        "Dados sensíveis removidos da tela. Se você confirmou, o MFA pode estar ativo. Códigos de recuperação não podem ser consultados novamente.",
      );
    };
    const ocultar = () => {
      if (document.visibilityState === "hidden") setOculto(true);
    };
    document.addEventListener("visibilitychange", ocultar);
    window.addEventListener("pagehide", limpar);
    return () => {
      invalidarRespostas();
      document.removeEventListener("visibilitychange", ocultar);
      window.removeEventListener("pagehide", limpar);
    };
  }, []);
  useEffect(() => {
    titulo.current?.focus();
  }, [pendente, codigos, oculto]);
  useEffect(() => {
    if (mensagem) aviso.current?.focus();
  }, [mensagem]);
  useEffect(() => {
    if (!pendente) return;
    const timer = setTimeout(
      () => {
        setPendente(null);
        setMensagem("A autorização expirou. Informe sua senha para iniciar novamente.");
      },
      Math.max(0, new Date(pendente.expiraEm).getTime() - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [pendente]);
  async function enviar(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (bloqueado.current) return;
    bloqueado.current = true;
    const formulario = event.currentTarget;
    const dados = new FormData(formulario);
    const corpo = pendente
      ? { comprovante: pendente.comprovante, codigo: dados.get("codigo") }
      : { senha: dados.get("senha") };
    formulario.reset();
    setOcupado(true);
    setMensagem("");
    setSessaoExpirada(false);
    const atual = geracao.current;
    try {
      const csrf = await getCsrfToken();
      if (!csrf) throw new Error();
      const resposta = await fetch(`/api/seguranca/mfa/${pendente ? "confirmacao" : "cadastro"}`, {
        method: "POST",
        credentials: "same-origin",
        cache: "no-store",
        headers: { "Content-Type": "application/json", "X-CSRF-Token": csrf },
        body: JSON.stringify({ ...corpo, usuarioEsperadoId: usuarioId }),
      });
      const resultado = await resposta.json();
      if (geracao.current !== atual) return;
      if (!resposta.ok) {
        if ([401, 409, 503].includes(resposta.status)) setPendente(null);
        setSessaoExpirada(resposta.status === 401);
        const descricao =
          typeof resultado.erro === "string"
            ? resultado.erro
            : "Não foi possível concluir o cadastro.";
        setMensagem(
          resposta.status === 401
            ? "Sua sessão expirou. Entre novamente para configurar o autenticador."
            : resposta.status === 503
              ? "O cadastro está indisponível. Tente novamente mais tarde."
              : resposta.status === 400
                ? `${descricao} Confira ${pendente ? "o código" : "a senha"} e tente novamente.`
                : descricao,
        );
        return;
      }
      if (pendente) {
        setPendente(null);
        setCodigos(resultado.codigosRecuperacao);
        setAtivado(true);
      } else setPendente(resultado);
    } catch {
      if (geracao.current === atual)
        setMensagem(
          "Não foi possível receber a resposta. Se você confirmou, o MFA pode estar ativo. Não é possível consultar os códigos novamente.",
        );
    } finally {
      bloqueado.current = false;
      setOcupado(false);
    }
  }
  if (oculto && (pendente || codigos))
    return (
      <section className={styles.painel}>
        <h2 ref={titulo} tabIndex={-1}>
          Dados do autenticador ocultos
        </h2>
        <p role="status">
          Você pode alternar para o aplicativo autenticador e voltar antes do prazo. Os dados
          permanecem somente nesta página.
        </p>
        <button type="button" onClick={() => setOculto(false)}>
          Voltar ao cadastro
        </button>
      </section>
    );
  return (
    <section className={styles.painel} aria-busy={ocupado}>
      <h2 ref={titulo} tabIndex={-1}>
        {codigos
          ? "MFA ativado: guarde seus códigos"
          : pendente
            ? "2. Confirme o autenticador"
            : "1. Confirme sua senha"}
      </h2>
      <p
        id="mfa-estado"
        role="status"
        aria-live="polite"
        ref={aviso}
        tabIndex={-1}
        className={styles.estado}
      >
        {ocupado ? "Processando com segurança…" : mensagem}
      </p>
      {sessaoExpirada && (
        <Link className={styles.voltar} href="/login">
          Entrar novamente
        </Link>
      )}
      {codigos ? (
        <>
          <p>
            Estes códigos aparecem somente agora. Guarde-os em local seguro, fora deste dispositivo.
            Cada código funciona uma única vez.
          </p>
          <ul className={styles.codigos}>
            {codigos.map((codigo) => (
              <li key={codigo}>
                <code>{codigo}</code>
              </li>
            ))}
          </ul>
          <button
            type="button"
            onClick={() => {
              setCodigos(null);
              setMensagem("Códigos removidos. MFA ativado nesta conta.");
            }}
          >
            Já guardei os códigos; ocultar
          </button>
        </>
      ) : ativado ? (
        <p role="status">MFA ativo. Use o autenticador ao entrar novamente.</p>
      ) : (
        <form onSubmit={enviar}>
          {pendente ? (
            <>
              <p>
                No aplicativo autenticador, adicione uma chave manual com os parâmetros abaixo. A
                conta só será ativada depois da confirmação.
              </p>
              <dl>
                <dt>Chave secreta</dt>
                <dd className={styles.segredo}>
                  <code>{pendente.segredoBase32}</code>
                </dd>
                <dt>Configuração</dt>
                <dd>Baseada em tempo · SHA1 · 6 dígitos · 30 segundos</dd>
              </dl>
              <p>
                Confirme antes de {new Date(pendente.expiraEm).toLocaleTimeString("pt-BR")}. Não
                compartilhe esta chave.
              </p>
              <label htmlFor="codigo">Código de seis dígitos</label>
              <input
                aria-describedby="mfa-estado"
                id="codigo"
                name="codigo"
                inputMode="numeric"
                autoComplete="one-time-code"
                pattern="[0-9]{6}"
                maxLength={6}
                required
                disabled={ocupado}
              />
            </>
          ) : (
            <>
              <p>
                Use sua senha atual. Se o MFA já estiver ativo, este cadastro não poderá
                substituí-lo.
              </p>
              <label htmlFor="senha">Senha atual</label>
              <input
                aria-describedby="mfa-estado"
                id="senha"
                name="senha"
                type="password"
                autoComplete="current-password"
                maxLength={128}
                required
                disabled={ocupado}
              />
            </>
          )}
          <button disabled={ocupado}>
            {pendente ? "Confirmar e ativar MFA" : "Preparar autenticador"}
          </button>
        </form>
      )}
      <p>
        Ao trocar de aplicativo, os dados ficam ocultos. Ao sair desta página, são removidos. Este
        fluxo não desativa MFA nem gera novos códigos para contas já ativas.
      </p>
    </section>
  );
}
