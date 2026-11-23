import { consultarPropostaEstornoCompartilhado } from "../../application/estornos-compartilhados/consultar-proposta";
import "server-only";
import { z } from "zod";
import { autenticarRequest } from "../../../../shared/auth/http";
import { SessaoInvalida } from "../../../../shared/auth/servico";
import { AcessoNegado } from "../../../../shared/auth/policies/erros";
import { ErroHttp, headersPrivados, lerMutacao } from "../../../../shared/auth/mutacao";
import { obterBanco } from "../../../../shared/database/client";
import { criarGestaoEstornosCompartilhados } from "../../application/estornos-compartilhados/gestao";
import { criarExecucaoReversaoCompartilhada } from "../../application/estornos-compartilhados/executar";
import { ConflitoEstornoCompartilhado } from "../../domain/estornos-compartilhados/plano";
import { ConflitoExecucaoReversao } from "../../domain/estornos-compartilhados/execucao";
const json = (d: unknown, status = 200) => Response.json(d, { status, headers: headersPrivados });
export const estornosCompartilhadosHttp = {
  async POST(req: Request) {
    try {
      const ator = await autenticarRequest(req);
      if (new URL(req.url).search) throw new ErroHttp(400, "A ação não aceita parâmetros na URL.");
      const { acao, usuarioEsperadoId, ...dados } = z
        .object({
          acao: z.enum([
            "conferir",
            "solicitar",
            "aprovar",
            "conferir_execucao",
            "aplicar",
            "obter_proposta",
          ]),
          usuarioEsperadoId: z.uuid().transform((v) => v.toLowerCase()),
        })
        .passthrough()
        .parse(await lerMutacao(req));
      if (usuarioEsperadoId !== ator.id) throw new AcessoNegado();
      const banco = obterBanco();
      if (acao === "obter_proposta")
        return json(await consultarPropostaEstornoCompartilhado(banco, ator, dados));
      if (acao === "aplicar")
        return json(await criarExecucaoReversaoCompartilhada(banco).aplicar(ator, dados));
      if (acao === "conferir_execucao")
        return json(await criarExecucaoReversaoCompartilhada(banco).conferir(ator, dados));
      return json(await criarGestaoEstornosCompartilhados(banco)[acao](ator, dados));
    } catch (e) {
      if (e instanceof SessaoInvalida) return json({ erro: "Sessão inválida ou expirada." }, 401);
      if (e instanceof AcessoNegado) return json({ erro: "Acesso negado." }, 403);
      if (e instanceof ErroHttp) return json({ erro: e.message }, e.status);
      if (e instanceof z.ZodError)
        return json({ erro: "Confira IDs, centavos, versão, fonte e confirmação contábil." }, 400);
      if (e instanceof ConflitoExecucaoReversao)
        return json({ erro: e.message, codigo: e.codigo }, 409);
      if (e instanceof ConflitoEstornoCompartilhado) return json({ erro: e.message }, 409);
      return json(
        { erro: "Operação indisponível. Confira o histórico e preserve a chave para retentar." },
        503,
      );
    }
  },
};
