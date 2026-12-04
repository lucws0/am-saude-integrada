"use client";

import Link from "next/link";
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

export function AbasSelecao<T extends string>({
  rotulo,
  itens,
  valor,
  aoSelecionar,
  desabilitado = false,
  className = "",
}: {
  rotulo: string;
  itens: readonly { valor: T; titulo: string }[];
  valor: T;
  aoSelecionar: (valor: T) => void;
  desabilitado?: boolean;
  className?: string;
}) {
  return (
    <div className={`ui-abas ${className}`} role="group" aria-label={rotulo}>
      {itens.map((item) => (
        <button
          key={item.valor}
          className="ui-aba"
          type="button"
          aria-pressed={valor === item.valor}
          disabled={desabilitado}
          onClick={() => aoSelecionar(item.valor)}
        >
          {item.titulo}
        </button>
      ))}
    </div>
  );
}

export function AbasNavegacao({
  rotulo,
  itens,
  atual,
  className = "",
}: {
  rotulo: string;
  itens: readonly { href: string; titulo: string }[];
  atual: string;
  className?: string;
}) {
  return (
    <nav className={`ui-abas ${className}`} aria-label={rotulo}>
      {itens.map((item) => (
        <Link
          key={item.href}
          className="ui-aba"
          href={item.href}
          prefetch={false}
          aria-current={atual === item.href ? "page" : undefined}
        >
          {item.titulo}
        </Link>
      ))}
    </nav>
  );
}

export function CabecalhoSecao({
  titulo,
  descricao,
  acao,
}: {
  titulo: string;
  descricao?: string;
  acao?: ReactNode;
}) {
  return (
    <header className="ui-cabecalho-secao">
      <div>
        <h2>{titulo}</h2>
        {descricao && <p>{descricao}</p>}
      </div>
      {acao && <div className="ui-cabecalho-secao-acao">{acao}</div>}
    </header>
  );
}

export function EstadoTela({
  tipo,
  aoRecuperar,
  titulo,
  descricao,
  rotuloAcao,
  nivelTitulo = 2,
  acao,
}: {
  tipo: "carregando" | "vazio" | "erro" | "negado" | "sucesso";
  aoRecuperar?: () => void;
  titulo?: string;
  descricao?: ReactNode;
  rotuloAcao?: string;
  nivelTitulo?: 1 | 2;
  acao?: ReactNode;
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
    sucesso: ["Operação concluída", "A solicitação foi concluída com sucesso."],
  } as const;
  const rotulos = {
    vazio: "Limpar filtros",
    erro: "Tentar novamente",
    negado: "Voltar à agenda",
    sucesso: "Continuar",
  } as const;
  const [tituloPadrao, descricaoPadrao] = textos[tipo];
  const Titulo = nivelTitulo === 1 ? "h1" : "h2";
  const acaoFinal =
    acao ??
    (aoRecuperar && tipo !== "carregando" ? (
      <Botao aparencia="secundario" onClick={aoRecuperar}>
        {rotuloAcao ?? rotulos[tipo as keyof typeof rotulos]}
      </Botao>
    ) : null);
  return (
    <section className={`ui-estado ui-estado--${tipo}`} aria-busy={tipo === "carregando"}>
      <p className="ui-estado-marca" aria-hidden="true">
        {tipo === "erro" ? "!" : tipo === "negado" ? "—" : tipo === "sucesso" ? "✓" : "○"}
      </p>
      <Titulo>{titulo ?? tituloPadrao}</Titulo>
      <p role={tipo === "erro" ? "alert" : "status"}>{descricao ?? descricaoPadrao}</p>
      {tipo === "carregando" ? (
        <div className="ui-esqueleto-grupo" aria-hidden="true">
          <span className="ui-esqueleto ui-esqueleto--titulo" />
          <span className="ui-esqueleto" />
          <span className="ui-esqueleto ui-esqueleto--curto" />
        </div>
      ) : acaoFinal ? (
        <div className="ui-estado-acao">{acaoFinal}</div>
      ) : null}
    </section>
  );
}

function manterFocoDialogo(evento: KeyboardEvent<HTMLDialogElement>) {
  if (evento.key !== "Tab") return;
  const elementos = [
    ...evento.currentTarget.querySelectorAll<HTMLElement>(
      'button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), a[href], [tabindex]:not([tabindex="-1"])',
    ),
  ].filter((elemento) => elemento.getClientRects().length > 0);
  const primeiro = elementos[0];
  const ultimo = elementos.at(-1);
  if (!primeiro || !ultimo) return;
  if (evento.shiftKey && document.activeElement === primeiro) {
    evento.preventDefault();
    ultimo.focus();
  } else if (!evento.shiftKey && document.activeElement === ultimo) {
    evento.preventDefault();
    primeiro.focus();
  }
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
      onKeyDown={manterFocoDialogo}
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

export function Painel({
  aberto,
  titulo,
  descricao,
  aoFechar,
  children,
  rotuloFechar = "Fechar painel",
  largura = "medio",
}: {
  aberto: boolean;
  titulo: string;
  descricao?: string;
  aoFechar: () => void;
  children?: ReactNode;
  rotuloFechar?: string;
  largura?: "medio" | "largo";
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  useEffect(() => {
    const elemento = ref.current;
    if (!elemento) return;
    if (aberto && !elemento.open) elemento.showModal();
    if (!aberto && elemento.open) elemento.close();
  }, [aberto]);
  return (
    <dialog
      ref={ref}
      className={`ui-painel ui-painel--${largura}`}
      aria-labelledby={`${id}-titulo`}
      aria-describedby={descricao ? `${id}-descricao` : undefined}
      onClose={aoFechar}
      onCancel={(evento) => {
        evento.preventDefault();
        aoFechar();
      }}
      onKeyDown={manterFocoDialogo}
      onClick={(evento) => {
        if (evento.target === evento.currentTarget) aoFechar();
      }}
    >
      <div className="ui-painel-conteudo">
        <div className="ui-painel-topo">
          <div className="ui-painel-titulos">
            <h2 id={`${id}-titulo`}>{titulo}</h2>
            {descricao && (
              <p id={`${id}-descricao`} className="ui-painel-descricao">
                {descricao}
              </p>
            )}
          </div>
          <Botao aparencia="discreto" aria-label={rotuloFechar} onClick={aoFechar}>
            ×
          </Botao>
        </div>
        <div className="ui-painel-corpo">{children}</div>
      </div>
    </dialog>
  );
}
