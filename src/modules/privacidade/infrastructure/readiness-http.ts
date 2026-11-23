import "server-only";
import { autenticarRequest } from "../../../shared/auth/http";
import { SessaoInvalida } from "../../../shared/auth/servico";
import { carregarSujeito } from "../../../shared/auth/policies/servidor";
import { AcessoNegado } from "../../../shared/auth/policies/erros";
import { obterBanco } from "../../../shared/database/client";

const headers = {
  "Cache-Control": "private, no-store",
  Pragma: "no-cache",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
};
const responder = (status: number) =>
  Response.json({ status: status === 200 ? "ready" : "unavailable" }, { status, headers });
/** Prontidão privada do banco/sessão. Não comprova storage, workers ou homologação. */
export async function readinessGET(request: Request) {
  try {
    const ator = await autenticarRequest(request);
    await obterBanco().$transaction(
      async (tx) => {
        const sujeito = await carregarSujeito(tx, ator);
        if (!sujeito.perfis.includes("admin")) throw new AcessoNegado();
        if (process.env.AM_READINESS_ENABLED !== "true") throw new Error();
        await tx.$queryRaw`SELECT 1`;
      },
      { maxWait: 1000, timeout: 3000 },
    );
    return responder(200);
  } catch (erro) {
    if (erro instanceof SessaoInvalida) return responder(401);
    if (erro instanceof AcessoNegado) return responder(403);
    return responder(503);
  }
}
