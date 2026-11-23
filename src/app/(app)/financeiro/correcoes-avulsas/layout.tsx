import type { ReactNode } from "react";
import { exigirAdminConferenciaAvulsa } from "@/modules/financeiro/infrastructure/correcoes-avulsas-pagina";
import { exigirIdentidade } from "@/shared/auth/pagina";

export default async function Layout({ children }: { children: ReactNode }) {
  // O redirecionamento de autenticação deve acontecer antes do fallback de streaming.
  await exigirAdminConferenciaAvulsa(await exigirIdentidade());
  return children;
}
