import type { IconeNome } from "@/shared/ui/icones";

export type ItemNavegacao = Readonly<{
  titulo: string;
  href: string;
  icone: IconeNome;
}>;

export type GrupoNavegacao = Readonly<{
  titulo: string;
  itens: readonly ItemNavegacao[];
}>;

export type ContextoAppShell = Readonly<{
  usuario: Readonly<{
    nome: string;
    iniciais: string;
    perfil: string;
  }>;
  clinica: Readonly<{
    nome: string;
  }>;
  grupos: readonly GrupoNavegacao[];
  submenus: Readonly<Record<string, readonly ItemNavegacao[]>>;
  acoesRapidas: readonly ItemNavegacao[];
  rotulos: Readonly<Record<string, string>>;
}>;
