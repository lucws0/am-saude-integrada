import type { ReactNode } from "react";
import { exigirIdentidade } from "@/shared/auth/pagina";
import { exigirRepasseProprio } from "@/modules/financeiro/infrastructure/repasse-proprio-pagina";
export default async function Layout({ children }: { children: ReactNode }) {
  await exigirRepasseProprio(await exigirIdentidade());
  return children;
}
