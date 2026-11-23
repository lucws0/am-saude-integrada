import type { ReactNode } from "react";
import { exigirIdentidade } from "@/shared/auth/pagina";
import { exigirAcessoRepasses } from "@/modules/financeiro/infrastructure/repasses-pagina";
export default async function Layout({ children }: { children: ReactNode }) {
  await exigirAcessoRepasses(await exigirIdentidade());
  return children;
}
