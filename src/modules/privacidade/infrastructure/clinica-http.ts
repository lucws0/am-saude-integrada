import "server-only";
import { z } from "zod";
import type { Prisma } from "../../../shared/database/generated/prisma/client";
import { autenticarRequest } from "../../../shared/auth/http";
import { SessaoInvalida } from "../../../shared/auth/servico";
import { AcessoNegado } from "../../../shared/auth/policies/erros";
import { ErroHttp, headersPrivados, lerMutacao } from "../../../shared/auth/mutacao";
import { obterBanco } from "../../../shared/database/client";
import { carregarChaveiro } from "../../../shared/crypto/campos";
import { criarConsultasClinicas, recursoClinico } from "../application/clinica/consultas";
import { criarAprovacaoClinicaPrisma } from "../application/aprovacao-clinica";
import { criarExportacaoClinicaPrisma } from "../../pacientes/application/privacidade/exportacao-clinica/prisma";
import { criarDownloadParcelaClinicaPrisma } from "../../pacientes/application/privacidade/exportacao-clinica/baixar";
import { criarRegistroEntregaClinicaPrisma } from "../../pacientes/application/privacidade/exportacao-clinica/entrega";
const headers = { ...headersPrivados, Pragma: "no-cache", "X-Content-Type-Options": "nosniff" };
const json = (v: unknown, status = 200) => Response.json(v, { status, headers });
export async function clinicaPOST(req: Request) {
  try {
    const ator = await autenticarRequest(req);
    if (new URL(req.url).search) throw new ErroHttp(400, "Parâmetros na URL não são aceitos.");
    const { operacao, usuarioEsperadoId, ...c } = z
      .object({
        operacao: z.enum([
          "listar",
          "conferir",
          "aprovar",
          "revogar",
          "gerar",
          "baixar",
          "entregar",
        ]),
        usuarioEsperadoId: z.uuid(),
      })
      .passthrough()
      .parse(await lerMutacao(req));
    if (usuarioEsperadoId !== ator.id) throw new AcessoNegado();
    if (Object.hasOwn(c, "acao")) throw new ErroHttp(400, "Campo inesperado.");
    const revalidar = async () => {
      const atual = await autenticarRequest(req);
      if (atual.id !== ator.id || atual.clinicaId !== ator.clinicaId) throw new SessaoInvalida();
    };
    const banco = obterBanco();
    const consultas = criarConsultasClinicas(banco, revalidar);
    let resultado: unknown;
    if (operacao === "listar")
      resultado = await consultas.listar(
        ator,
        z.strictObject({ recurso: recursoClinico }).parse(c).recurso,
      );
    else if (operacao === "conferir") resultado = await consultas.conferir(ator, c);
    else if (operacao === "baixar") {
      const r = await criarDownloadParcelaClinicaPrisma(banco, carregarChaveiro, revalidar).baixar(
        ator,
        { ...c, usuarioEsperadoId },
      );
      return new Response(r.texto, {
        headers: {
          ...headers,
          "Content-Type": "application/json; charset=utf-8",
          "Content-Disposition": `attachment; filename="${r.arquivo}"`,
        },
      });
    } else if (operacao === "entregar") {
      resultado = await criarRegistroEntregaClinicaPrisma(
        banco,
        carregarChaveiro,
        revalidar,
      ).registrar(ator, { ...c, usuarioEsperadoId });
    } else {
      // Reutiliza a transação dos casos existentes e revalida a sessão antes do commit.
      const transacional = {
        $transaction: async <T>(
          fn: (tx: Prisma.TransactionClient) => Promise<T>,
          op?: {
            maxWait?: number;
            timeout?: number;
            isolationLevel?: Prisma.TransactionIsolationLevel;
          },
        ) =>
          banco.$transaction(async (tx) => {
            await revalidar();
            const r = await fn(tx);
            await revalidar();
            return r;
          }, op),
        // Os casos existentes usam somente a sobrecarga interativa; a sobrecarga de array não é exposta por este adaptador.
      } as unknown as Pick<typeof banco, "$transaction">;
      if (operacao === "gerar") {
        const dados = z
          .strictObject({
            solicitacaoId: z.uuid(),
            versao: z.number().int().positive(),
            recurso: recursoClinico,
          })
          .parse(c);
        resultado = await criarExportacaoClinicaPrisma(transacional, carregarChaveiro).gerar(ator, {
          ...dados,
          categorias: ["clinico"],
        });
      } else
        resultado = await criarAprovacaoClinicaPrisma(transacional, carregarChaveiro).executar(
          ator,
          { ...c, acao: operacao },
        );
    }
    await revalidar();
    return json(resultado);
  } catch (e) {
    if (e instanceof SessaoInvalida) return json({ erro: "Sessão inválida ou expirada." }, 401);
    if (e instanceof AcessoNegado) return json({ erro: "Acesso negado." }, 403);
    if (e instanceof ErroHttp) return json({ erro: "Requisição recusada." }, e.status);
    if (e instanceof z.ZodError) return json({ erro: "Confira os campos e confirmações." }, 400);
    return json(
      { erro: "Operação clínica indisponível. Atualize os dados antes de tentar novamente." },
      503,
    );
  }
}

export async function clinicaGET(req: Request) {
  try {
    const ator = await autenticarRequest(req);
    const params = new URL(req.url).searchParams;
    if ([...params.keys()].some((k) => params.getAll(k).length !== 1)) throw new AcessoNegado();
    const c = z
      .strictObject({
        acao: z.literal("listar"),
        usuarioEsperadoId: z.uuid(),
        recurso: recursoClinico,
      })
      .parse(Object.fromEntries(params));
    if (c.usuarioEsperadoId !== ator.id) throw new AcessoNegado();
    const revalidar = async () => {
      const a = await autenticarRequest(req);
      if (a.id !== ator.id || a.clinicaId !== ator.clinicaId) throw new SessaoInvalida();
    };
    return json(await criarConsultasClinicas(obterBanco(), revalidar).listar(ator, c.recurso));
  } catch (e) {
    if (e instanceof SessaoInvalida) return json({ erro: "Sessão inválida ou expirada." }, 401);
    if (e instanceof AcessoNegado) return json({ erro: "Acesso negado." }, 403);
    if (e instanceof z.ZodError) return json({ erro: "Consulta inválida." }, 400);
    return json({ erro: "Consulta clínica indisponível." }, 503);
  }
}
