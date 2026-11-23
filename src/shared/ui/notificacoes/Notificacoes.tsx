"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import "./notificacoes.css";

type Tipo = "sucesso" | "erro" | "aviso";
type Notificacao = { id: number; texto: string; tipo: Tipo };
type ContextoNotificacoes = {
  notificar: (texto: string, tipo?: Tipo) => void;
};

const Contexto = createContext<ContextoNotificacoes | null>(null);
const LIMITE = 3;
const DURACAO: Record<Tipo, number> = { sucesso: 5000, aviso: 6000, erro: 8000 };
const MARCA: Record<Tipo, string> = { sucesso: "✓", erro: "!", aviso: "i" };

export function ProvedorNotificacoes({ children }: { children: ReactNode }) {
  const [notificacoes, setNotificacoes] = useState<Notificacao[]>([]);
  const proximoId = useRef(0);
  const temporizadores = useRef(new Map<number, ReturnType<typeof setTimeout>>());

  const remover = useCallback((id: number) => {
    const temporizador = temporizadores.current.get(id);
    if (temporizador !== undefined) clearTimeout(temporizador);
    temporizadores.current.delete(id);
    setNotificacoes((atuais) => atuais.filter((notificacao) => notificacao.id !== id));
  }, []);

  const notificar = useCallback(
    (texto: string, tipo: Tipo = "sucesso") => {
      if (!texto.trim()) return;
      const id = ++proximoId.current;
      setNotificacoes((atuais) => [...atuais, { id, texto, tipo }].slice(-LIMITE));
      temporizadores.current.set(
        id,
        setTimeout(() => remover(id), DURACAO[tipo]),
      );
    },
    [remover],
  );

  useEffect(() => {
    const pendentes = temporizadores.current;
    return () => {
      for (const temporizador of pendentes.values()) clearTimeout(temporizador);
      pendentes.clear();
    };
  }, []);

  const valor = useMemo(() => ({ notificar }), [notificar]);

  return (
    <Contexto.Provider value={valor}>
      {children}
      <div className="notificacoes" aria-label="Avisos da clínica">
        <div className="notificacoes-grupo" role="status" aria-live="polite" aria-atomic="false">
          {notificacoes
            .filter((notificacao) => notificacao.tipo !== "erro")
            .map((notificacao) => (
              <NotificacaoItem key={notificacao.id} notificacao={notificacao} remover={remover} />
            ))}
        </div>
        <div className="notificacoes-grupo" role="alert" aria-live="assertive" aria-atomic="false">
          {notificacoes
            .filter((notificacao) => notificacao.tipo === "erro")
            .map((notificacao) => (
              <NotificacaoItem key={notificacao.id} notificacao={notificacao} remover={remover} />
            ))}
        </div>
      </div>
    </Contexto.Provider>
  );
}

function NotificacaoItem({
  notificacao,
  remover,
}: {
  notificacao: Notificacao;
  remover: (id: number) => void;
}) {
  return (
    <div className={`notificacao notificacao--${notificacao.tipo}`}>
      <span className="notificacao-marca" aria-hidden="true">
        {MARCA[notificacao.tipo]}
      </span>
      <p>{notificacao.texto}</p>
      <button
        type="button"
        className="notificacao-fechar"
        aria-label={`Fechar aviso: ${notificacao.texto}`}
        onClick={() => remover(notificacao.id)}
      >
        <span aria-hidden="true">×</span>
      </button>
    </div>
  );
}

export function useNotificacoes() {
  const contexto = useContext(Contexto);
  if (!contexto) throw new Error("useNotificacoes precisa estar dentro de ProvedorNotificacoes");
  return contexto;
}
