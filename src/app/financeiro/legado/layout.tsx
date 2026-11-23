import type { ReactNode } from "react";
import { exigirIdentidade } from "@/shared/auth/pagina";
import { exigirAdminLegado } from "@/modules/financeiro/infrastructure/legado-faturamento-pagina";
export default async function Layout({ children }: { children: ReactNode }) {
  await exigirAdminLegado(await exigirIdentidade());
  return children;
}
