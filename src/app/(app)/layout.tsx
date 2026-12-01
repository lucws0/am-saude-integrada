import type { ReactNode } from "react";
import { exigirIdentidade } from "@/shared/auth/pagina";
import { AppShell } from "@/shared/ui/app-shell/AppShell";
import { carregarContextoApp } from "@/modules/identidade/infrastructure/contexto-app";
import { ProvedorNotificacoes } from "@/shared/ui/notificacoes/Notificacoes";

export const dynamic = "force-dynamic";

export default async function LayoutAplicacao({ children }: { children: ReactNode }) {
  const identidade = await exigirIdentidade();
  const contexto = await carregarContextoApp(identidade);
  return (
    <ProvedorNotificacoes>
      <AppShell contexto={contexto}>{children}</AppShell>
    </ProvedorNotificacoes>
  );
}
