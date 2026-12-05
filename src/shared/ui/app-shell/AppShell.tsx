"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import {
  assinarPreferenciaFinanceiro,
  lerPreferenciaFinanceiro,
  preferenciaFinanceiroServidor,
  salvarPreferenciaFinanceiro,
} from "./preferencia-financeiro";
import { Icone } from "@/shared/ui/icones";
import type { ContextoAppShell, ItemNavegacao } from "./contexto";
import { Sair } from "./sair";
import "./AppShell.css";

type Props = Readonly<{
  contexto: ContextoAppShell;
  children: ReactNode;
}>;

function semBarraFinal(valor: string) {
  return valor.length > 1 ? valor.replace(/\/+$/, "") : valor;
}

function corresponde(href: string, pathname: string) {
  const alvo = semBarraFinal(href);
  const atual = semBarraFinal(pathname);
  return atual === alvo || atual.startsWith(`${alvo}/`);
}

function rotuloDoSegmento(segmento: string, rotulos: ContextoAppShell["rotulos"]) {
  if (rotulos[segmento]) return rotulos[segmento];
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(segmento))
    return "Detalhes";
  try {
    return decodeURIComponent(segmento);
  } catch {
    return segmento;
  }
}

export function AppShell({ contexto, children }: Props) {
  const pathname = usePathname();
  const caminho = semBarraFinal(pathname);
  const [menuAberto, setMenuAberto] = useState(false);
  const preferenciaFinanceiro = useSyncExternalStore(
    assinarPreferenciaFinanceiro,
    lerPreferenciaFinanceiro,
    preferenciaFinanceiroServidor,
  );
  const drawerRef = useRef<HTMLElement>(null);
  const botaoMenuRef = useRef<HTMLButtonElement>(null);
  const caminhoAnterior = useRef(caminho);

  const itens = useMemo(() => {
    const submenus = Object.values(contexto.submenus).flat();
    return contexto.grupos.flatMap((grupo) => [...grupo.itens]).concat(submenus);
  }, [contexto]);

  const itemAtual = useMemo(
    () =>
      itens
        .filter((item) => corresponde(item.href, caminho))
        .sort((a, b) => b.href.length - a.href.length)[0],
    [itens, caminho],
  );

  const itensFinanceiro = contexto.submenus["/financeiro"] ?? [];
  const financeiroNoCaminho =
    caminho.startsWith("/financeiro") ||
    itensFinanceiro.some((item) => corresponde(item.href, caminho));
  const financeiroAberto = preferenciaFinanceiro ?? financeiroNoCaminho;

  const trilha = useMemo(() => {
    const segmentos = caminho.split("/").filter(Boolean);
    const partes = [
      "Clínica",
      ...segmentos.map((segmento) => rotuloDoSegmento(segmento, contexto.rotulos)),
    ];
    return partes.filter((parte, indice) => indice === 0 || parte !== partes[indice - 1]);
  }, [caminho, contexto.rotulos]);

  // A página que já oferece a própria ação de criação não repete o atalho no topo.
  const acoesVisiveis = useMemo(
    () =>
      contexto.acoesRapidas.filter((acao) => {
        const destino = semBarraFinal(acao.href.split("?")[0]);
        return destino !== caminho && !destino.startsWith(`${caminho}/`);
      }),
    [contexto.acoesRapidas, caminho],
  );

  const fecharMenu = useCallback(() => setMenuAberto(false), []);

  useEffect(() => {
    // Comparar o caminho evita mover o foco na carga inicial (inclusive no duplo efeito do Strict Mode).
    if (caminhoAnterior.current === caminho) return;
    caminhoAnterior.current = caminho;
    setMenuAberto(false);
    const quadro = requestAnimationFrame(() => {
      const titulo = document.querySelector<HTMLElement>("main#conteudo h1");
      if (!titulo) return;
      titulo.setAttribute("tabindex", "-1");
      titulo.focus({ preventScroll: true });
      window.scrollTo({ top: 0, behavior: "auto" });
    });
    return () => cancelAnimationFrame(quadro);
  }, [caminho]);

  useEffect(() => {
    const consulta = window.matchMedia("(min-width: 900px)");
    const aoRedimensionar = (evento: MediaQueryListEvent) => {
      if (evento.matches) setMenuAberto(false);
    };
    consulta.addEventListener("change", aoRedimensionar);
    return () => consulta.removeEventListener("change", aoRedimensionar);
  }, []);

  useEffect(() => {
    if (!menuAberto) return;
    const anterior = document.activeElement as HTMLElement | null;
    const anteriorOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    const focaveis = () =>
      Array.from(
        drawerRef.current?.querySelectorAll<HTMLElement>(
          'a[href], button:not([disabled]), summary, [tabindex]:not([tabindex="-1"])',
        ) ?? [],
      ).filter((elemento) => !elemento.closest("[hidden]"));

    const quadro = requestAnimationFrame(() => focaveis()[0]?.focus());

    function aoTeclado(evento: KeyboardEvent) {
      if (evento.key === "Escape") {
        evento.preventDefault();
        fecharMenu();
        return;
      }
      if (evento.key !== "Tab") return;
      const elementos = focaveis();
      if (!elementos.length) return;
      const primeiro = elementos[0];
      const ultimo = elementos[elementos.length - 1];
      if (evento.shiftKey && document.activeElement === primeiro) {
        evento.preventDefault();
        ultimo.focus();
      } else if (!evento.shiftKey && document.activeElement === ultimo) {
        evento.preventDefault();
        primeiro.focus();
      }
    }

    document.addEventListener("keydown", aoTeclado);
    return () => {
      cancelAnimationFrame(quadro);
      document.removeEventListener("keydown", aoTeclado);
      document.body.style.overflow = anteriorOverflow;
      if (anterior?.getClientRects().length) {
        anterior.focus();
      } else {
        document.querySelector<HTMLElement>(".shell-topo-marca")?.focus();
      }
    };
  }, [menuAberto, fecharMenu]);

  function alternarFinanceiro() {
    salvarPreferenciaFinanceiro(!financeiroAberto);
  }

  function renderItem(item: ItemNavegacao, subitem = false) {
    const ativo = itemAtual?.href === item.href;
    return (
      <Link
        key={item.href}
        href={item.href}
        className={`shell-link${ativo ? " ativo" : ""}${subitem ? " subitem" : ""}`}
        aria-label={item.titulo}
        aria-current={ativo ? "page" : undefined}
        onClick={fecharMenu}
      >
        <Icone nome={item.icone} tamanho={18} />
        <span>{item.titulo}</span>
      </Link>
    );
  }

  return (
    <div className={`app-shell${menuAberto ? " menu-aberto" : ""}`}>
      <aside
        id="shell-navegacao"
        className="shell-lateral"
        ref={drawerRef}
        aria-label="Navegação principal da clínica"
      >
        <div className="shell-lateral-topo">
          <div className="shell-marca">
            <span className="shell-marca-simbolo" aria-hidden="true">
              am
            </span>
            <span>
              <strong>AM Saúde Integrada</strong>
              <small>{contexto.clinica.nome}</small>
            </span>
          </div>
          <button
            type="button"
            className="shell-fechar-menu"
            aria-label="Fechar menu"
            onClick={fecharMenu}
          >
            <Icone nome="fechar" tamanho={20} />
          </button>
        </div>

        <nav className="shell-nav" aria-label="Módulos da clínica">
          {contexto.grupos.map((grupo) => (
            <div className="shell-grupo" key={grupo.titulo}>
              <p className="shell-legenda">{grupo.titulo}</p>
              {grupo.itens.map((item) => {
                if (item.href === "/financeiro" && itensFinanceiro.length) {
                  return (
                    <div className="shell-subgrupo" key={item.href}>
                      <button
                        type="button"
                        className={`shell-link shell-grupo-toggle${financeiroNoCaminho ? " no-caminho" : ""}`}
                        aria-label="Financeiro"
                        aria-expanded={financeiroAberto}
                        aria-controls="shell-submenu-financeiro"
                        onClick={alternarFinanceiro}
                      >
                        <Icone nome={item.icone} tamanho={18} />
                        <span>{item.titulo}</span>
                        <Icone
                          nome="chevron-baixo"
                          tamanho={16}
                          className={`shell-chevron${financeiroAberto ? " aberto" : ""}`}
                        />
                      </button>
                      <div
                        id="shell-submenu-financeiro"
                        className="shell-submenu"
                        hidden={!financeiroAberto}
                      >
                        {itensFinanceiro.map((subitem) => renderItem(subitem, true))}
                      </div>
                    </div>
                  );
                }
                return renderItem(item);
              })}
            </div>
          ))}
        </nav>

        <div className="shell-lateral-rodape">
          <Link
            href="/acesso"
            className="shell-usuario"
            aria-label={`Minha conta: ${contexto.usuario.nome}`}
            onClick={fecharMenu}
          >
            <span className="shell-avatar" aria-hidden="true">
              {contexto.usuario.iniciais}
            </span>
            <span>
              <strong>{contexto.usuario.nome}</strong>
              <small>{contexto.usuario.perfil}</small>
            </span>
          </Link>
          <Sair className="shell-botao-sair" />
        </div>
      </aside>

      {menuAberto && (
        <button
          type="button"
          className="shell-overlay"
          aria-label="Fechar menu de navegação"
          onClick={fecharMenu}
        />
      )}

      <div className="shell-area">
        <header className="shell-topo">
          <div className="shell-topo-esquerda">
            <button
              type="button"
              ref={botaoMenuRef}
              className="shell-abrir-menu"
              aria-expanded={menuAberto}
              aria-controls="shell-navegacao"
              onClick={() => setMenuAberto(true)}
            >
              <Icone nome="menu" tamanho={20} />
              <span>Menu</span>
            </button>
            <Link
              href="/acesso"
              className="shell-topo-marca"
              aria-label="AM Saúde Integrada, início"
            >
              <span className="shell-topo-marca-simbolo" aria-hidden="true">
                AM
              </span>
              <span className="shell-topo-marca-nome">AM Saúde Integrada</span>
            </Link>
            <nav aria-label="Trilha de navegação" className="shell-trilha">
              <ol>
                {trilha.map((parte, indice) => (
                  <li
                    key={`${parte}-${indice}`}
                    aria-current={indice === trilha.length - 1 ? "page" : undefined}
                  >
                    {parte}
                  </li>
                ))}
              </ol>
            </nav>
          </div>
          <div className="shell-topo-direita">
            {acoesVisiveis.length > 0 && (
              <nav className="shell-acoes-rapidas" aria-label="Ações rápidas">
                {acoesVisiveis.map((acao, indice) => (
                  <Link
                    key={acao.href}
                    href={acao.href}
                    className={`shell-acao-rapida${indice === 0 ? " shell-acao-rapida--primaria" : ""}`}
                    aria-label={acao.titulo}
                  >
                    <Icone nome={acao.icone} tamanho={16} />
                    <span>{acao.titulo}</span>
                  </Link>
                ))}
              </nav>
            )}
            <span className="shell-badge-perfil">{contexto.usuario.perfil}</span>
            <Link
              href="/acesso"
              className="shell-topo-avatar"
              aria-label={`Minha conta: ${contexto.usuario.nome}`}
            >
              {contexto.usuario.iniciais}
            </Link>
          </div>
        </header>
        <div className="shell-conteudo">{children}</div>
      </div>
    </div>
  );
}
