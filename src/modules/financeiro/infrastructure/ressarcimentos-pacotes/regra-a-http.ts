import "server-only";
import { z } from "zod";
import { autenticarRequest } from "../../../../shared/auth/http";
import { AcessoNegado } from "../../../../shared/auth/policies/erros";
import { ErroHttp, headersPrivados, lerMutacao } from "../../../../shared/auth/mutacao";
import { obterBanco } from "../../../../shared/database/client";
import { criarEncerramentoPacoteRegraA } from "../../application/ressarcimentos-pacotes/encerrar";
import { erroRessarcimento } from "./http";
export const regraAHttp = {
  async GET(req: Request) {
    try {
      const ator = await autenticarRequest(req),
        q: Record<string, string> = Object.create(null);
      for (const [k, v] of new URL(req.url).searchParams) {
        if (Object.hasOwn(q, k)) throw new ErroHttp(400, "Parâmetro repetido.");
        q[k] = v;
      }
      return Response.json(await criarEncerramentoPacoteRegraA(obterBanco()).conferir(ator, q), {
        headers: headersPrivados,
      });
    } catch (e) {
      return erroRessarcimento(e);
    }
  },
  async POST(req: Request) {
    try {
      const ator = await autenticarRequest(req);
      if (new URL(req.url).search) throw new ErroHttp(400, "A ação não aceita parâmetros na URL.");
      const { usuarioEsperadoId, ...dados } = z
        .object({ usuarioEsperadoId: z.uuid().transform((v) => v.toLowerCase()) })
        .passthrough()
        .parse(await lerMutacao(req));
      if (usuarioEsperadoId !== ator.id) throw new AcessoNegado();
      return Response.json(await criarEncerramentoPacoteRegraA(obterBanco()).aplicar(ator, dados), {
        headers: headersPrivados,
      });
    } catch (e) {
      return erroRessarcimento(e);
    }
  },
};
