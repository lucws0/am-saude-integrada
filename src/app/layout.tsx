import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "AM Saúde Integrada",
  description: "Clínica de psicologia e fisioterapia.",
  robots: { index: false, follow: false },
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="pt-BR">
      <body>
        <a className="pular-conteudo" href="#conteudo">
          Pular para o conteúdo
        </a>
        {children}
      </body>
    </html>
  );
}
