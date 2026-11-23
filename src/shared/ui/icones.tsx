import type { ReactNode, SVGProps } from "react";

export type IconeNome =
  | "agenda"
  | "ajuda"
  | "aviso"
  | "cadeado"
  | "chevron-baixo"
  | "clinica"
  | "coracao"
  | "cronometro"
  | "documento"
  | "equipe"
  | "fechar"
  | "financeiro"
  | "grafico"
  | "informacao"
  | "menu"
  | "olho"
  | "olho-fechado"
  | "pacientes"
  | "prontuario"
  | "privacidade"
  | "relatorios"
  | "sair"
  | "seguranca"
  | "seta-direita"
  | "usuario"
  | "visao-geral";

type Props = Omit<SVGProps<SVGSVGElement>, "name"> & {
  nome: IconeNome;
  tamanho?: number;
};

const tracos: Record<IconeNome, ReactNode> = {
  agenda: (
    <>
      <rect x="3" y="5" width="18" height="16" rx="2" />
      <path d="M8 3v4M16 3v4M3 10h18M8 14h3M8 17h7" />
    </>
  ),
  ajuda: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M9.5 9a2.6 2.6 0 1 1 3.7 2.4c-.8.4-1.2.9-1.2 1.8M12 17h.01" />
    </>
  ),
  aviso: (
    <>
      <path d="M10.3 3.8 2.6 17a2 2 0 0 0 1.7 3h15.4a2 2 0 0 0 1.7-3L13.7 3.8a2 2 0 0 0-3.4 0Z" />
      <path d="M12 9v4M12 17h.01" />
    </>
  ),
  cadeado: (
    <>
      <rect x="4" y="10" width="16" height="11" rx="2" />
      <path d="M8 10V7a4 4 0 0 1 8 0v3M12 14v3" />
    </>
  ),
  "chevron-baixo": <path d="m6 9 6 6 6-6" />,
  clinica: (
    <>
      <path d="M4 21V6l8-3 8 3v15M2 21h20" />
      <path d="M12 8v6M9 11h6M9 21v-4h6v4" />
    </>
  ),
  coracao: (
    <>
      <path d="M20.8 8.5c0 4.2-8.8 10-8.8 10s-8.8-5.8-8.8-10a4.6 4.6 0 0 1 8.8-1.7 4.6 4.6 0 0 1 8.8 1.7Z" />
      <path d="M5.5 12.5h3l1.5-2.5 2.5 5 1.5-2.5h4" />
    </>
  ),
  cronometro: (
    <>
      <circle cx="12" cy="13" r="8" />
      <path d="M12 9v4l2.5 1.5M9 2h6M12 5V2M18.5 6.5 20 5" />
    </>
  ),
  documento: (
    <>
      <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8Z" />
      <path d="M14 3v5h5M9 13h6M9 17h4" />
    </>
  ),
  equipe: (
    <>
      <circle cx="9" cy="8" r="3" />
      <path d="M3 20a6 6 0 0 1 12 0M16 5.3a3 3 0 0 1 0 5.4M17 14a6 6 0 0 1 4 6" />
    </>
  ),
  fechar: <path d="M6 6 18 18M18 6 6 18" />,
  financeiro: (
    <>
      <rect x="3" y="6" width="18" height="13" rx="2" />
      <path d="M7 6V5a2 2 0 0 1 2-2h6a2 2 0 0 1 2 2v1M3 12h18M7 16h3" />
    </>
  ),
  grafico: (
    <>
      <path d="M4 4v16h16" />
      <path d="m7 15 3-4 3 2 5-6" />
    </>
  ),
  informacao: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 11v5M12 8h.01" />
    </>
  ),
  menu: <path d="M4 7h16M4 12h16M4 17h16" />,
  olho: (
    <>
      <path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12Z" />
      <circle cx="12" cy="12" r="2.75" />
    </>
  ),
  "olho-fechado": (
    <>
      <path d="M3 3 21 21M10.6 6.1A9.7 9.7 0 0 1 12 6c6 0 9.5 6 9.5 6a17 17 0 0 1-2.4 3.1M6.3 7.9A16 16 0 0 0 2.5 12S6 18 12 18a9 9 0 0 0 3.3-.6" />
      <path d="M9.9 10a3 3 0 0 0 4.2 4.2" />
    </>
  ),
  pacientes: (
    <>
      <circle cx="12" cy="8" r="3.5" />
      <path d="M5 20a7 7 0 0 1 14 0" />
    </>
  ),
  prontuario: (
    <>
      <path d="M7 3h10a2 2 0 0 1 2 2v16H7a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Z" />
      <path d="M9 8h6M9 12h6M9 16h4" />
    </>
  ),
  privacidade: (
    <>
      <path d="M12 3 5 6v6c0 4.4 2.9 7.9 7 9 4.1-1.1 7-4.6 7-9V6Z" />
      <path d="m9 12 2 2 4-4" />
    </>
  ),
  relatorios: (
    <>
      <path d="M6 20V10M12 20V4M18 20v-7M3 20h18" />
    </>
  ),
  sair: (
    <>
      <path d="M10 4H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h4M14 16l4-4-4-4M18 12H9" />
    </>
  ),
  seguranca: (
    <>
      <path d="M12 3 5 6v6c0 4.4 2.9 7.9 7 9 4.1-1.1 7-4.6 7-9V6Z" />
      <path d="M12 8v4M12 15h.01" />
    </>
  ),
  "seta-direita": <path d="M5 12h14M13 6l6 6-6 6" />,
  usuario: (
    <>
      <circle cx="12" cy="8" r="3.5" />
      <path d="M5 20a7 7 0 0 1 14 0" />
    </>
  ),
  "visao-geral": (
    <>
      <rect x="3" y="3" width="7" height="7" rx="1" />
      <rect x="14" y="3" width="7" height="7" rx="1" />
      <rect x="3" y="14" width="7" height="7" rx="1" />
      <rect x="14" y="14" width="7" height="7" rx="1" />
    </>
  ),
};

export function Icone({ nome, tamanho = 20, className, ...props }: Props) {
  return (
    <svg
      width={tamanho}
      height={tamanho}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.75}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      className={className}
      {...props}
    >
      {tracos[nome]}
    </svg>
  );
}
