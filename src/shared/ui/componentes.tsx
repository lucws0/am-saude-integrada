"use client";

import {
  useEffect,
  useId,
  useRef,
  type ButtonHTMLAttributes,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import "./componentes.css";

export type Tom = "neutro" | "sucesso" | "aviso" | "perigo" | "informacao";

export function Botao({
  aparencia = "primario",
  className = "",
  type = "button",
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  aparencia?: "primario" | "secundario" | "discreto" | "perigo";
}) {
  return (
    <button type={type} className={`ui-botao ui-botao--${aparencia} ${className}`} {...props} />
  );
}

export function Selo({ tom = "neutro", children }: { tom?: Tom; children: ReactNode }) {
  return <span className={`ui-selo ui-tom--${tom}`}>{children}</span>;
}

export function EstadoTela({
  tipo,
  aoRecuperar,
}: {
  tipo: "carregando" | "vazio" | "erro" | "negado";
  aoRecuperar: () => void;
}) {
  const textos = {
    carregando: ["Carregando informações…", "Aguarde enquanto organizamos esta tela."],
    vazio: [
      "Nenhum resultado neste período",
      "Experimente outro período ou limpe os filtros para continuar.",
    ],
    erro: [
      "Não foi possível carregar esta tela",
      "Suas informações foram preservadas. Tente novamente.",
    ],
    negado: [
      "Você não tem acesso a estas informações",
      "Volte à agenda ou converse com o responsável da clínica sobre seu acesso.",
    ],
  } as const;
  const [titulo, descricao] = textos[tipo];
  return (
    <section className="ui-estado" aria-busy={tipo === "carregando"}>
      <p className="ui-estado-marca" aria-hidden="true">
        {tipo === "erro" ? "!" : tipo === "negado" ? "—" : "○"}
      </p>
      <h2>{titulo}</h2>
      <p role={tipo === "erro" ? "alert" : "status"}>{descricao}</p>
      {tipo === "carregando" ? (
        <div className="ui-esqueleto" aria-hidden="true" />
      ) : (
        <Botao aparencia="secundario" onClick={aoRecuperar}>
          {tipo === "erro"
            ? "Tentar novamente"
            : tipo === "vazio"
              ? "Limpar filtros"
              : "Voltar à agenda"}
        </Botao>
      )}
    </section>
  );
}

export function Dialogo({
  aberto,
  titulo,
  descricao,
  aoFechar,
  children,
}: {
  aberto: boolean;
  titulo: string;
  descricao: string;
  aoFechar: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  useEffect(() => {
    const elemento = ref.current;
    if (!elemento) return;
    if (aberto && !elemento.open) elemento.showModal();
    if (!aberto && elemento.open) elemento.close();
  }, [aberto]);
  function manterFoco(evento: KeyboardEvent<HTMLDialogElement>) {
    if (evento.key !== "Tab") return;
    const elementos = [
      ...evento.currentTarget.querySelectorAll<HTMLElement>(
        'button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), a[href], [tabindex]:not([tabindex="-1"])',
      ),
    ].filter((elemento) => elemento.getClientRects().length > 0);
    const primeiro = elementos[0];
    const ultimo = elementos.at(-1);
    if (evento.shiftKey && document.activeElement === primeiro) {
      evento.preventDefault();
      ultimo?.focus();
    } else if (!evento.shiftKey && document.activeElement === ultimo) {
      evento.preventDefault();
      primeiro?.focus();
    }
  }
  return (
    <dialog
      ref={ref}
      className="ui-dialogo"
      aria-labelledby={`${id}-titulo`}
      aria-describedby={`${id}-descricao`}
      onClose={aoFechar}
      onCancel={(evento) => {
        evento.preventDefault();
        aoFechar();
      }}
      onKeyDown={manterFoco}
    >
      <div className="ui-dialogo-topo">
        <h2 id={`${id}-titulo`}>{titulo}</h2>
        <Botao aparencia="discreto" aria-label="Fechar diálogo" onClick={aoFechar}>
          ×
        </Botao>
      </div>
      <p id={`${id}-descricao`} className="ui-descricao">
        {descricao}
      </p>
      {children}
    </dialog>
  );
}
