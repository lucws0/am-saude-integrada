import "server-only";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { autenticarRequest } from "./http";
import { SessaoInvalida } from "./servico";

export async function exigirIdentidade() {
  try {
    return await autenticarRequest(
      new Request("http://interno.invalid", { headers: { cookie: (await cookies()).toString() } }),
    );
  } catch (erro) {
    if (erro instanceof SessaoInvalida) redirect("/login");
    throw new Error("Acesso temporariamente indisponível");
  }
}
