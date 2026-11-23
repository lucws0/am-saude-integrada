import type { ReactNode } from "react";
import { exigirIdentidade } from "@/shared/auth/pagina";
import { exigirAcessoCaixa } from "@/modules/financeiro/infrastructure/caixa-pagina";
export default async function Layout({ children }: { children: ReactNode }) {
  await exigirAcessoCaixa(await exigirIdentidade());
  return children;
}
