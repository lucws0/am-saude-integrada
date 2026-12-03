import "server-only";
import { z } from "zod";
import { obterBanco } from "../../../shared/database/client";
import { autenticarRequest } from "../../../shared/auth/http";
import { SessaoInvalida } from "../../../shared/auth/servico";
import { AcessoNegado } from "../../../shared/auth/policies/erros";
import { ErroHttp, headersPrivados, lerMutacao } from "../../../shared/auth/mutacao";
import { ErroAgenda } from "../domain/configuracao";
import { criarOperacoesSessao } from "../application/operacoes";
import { criarGestaoSessoes } from "../application/sessoes";
import { criarGestaoRecorrencia, pedidoSerieSchema } from "../application/recorrencia";
import { criarPreviaSucessao } from "../application/previa-sucessao";
import { criarConsultaSerie } from "../application/serie-contexto";
import { criarSucessaoSerie } from "../application/sucessao";
const json = (d: unknown, status = 200) => Response.json(d, { status, headers: headersPrivados });
function erro(e: unknown) {
  if (e instanceof SessaoInvalida) return json({ erro: "Sessão inválida ou expirada." }, 401);
  if (e instanceof AcessoNegado) return json({ erro: e.message }, 403);
  if (e instanceof ErroAgenda) return json({ erro: e.message, codigo: e.codigo }, e.status);
  if (e instanceof ErroHttp) return json({ erro: e.message }, e.status);
  if (e instanceof z.ZodError) {
    const mensagens: Record<string, string> = {
      pacienteId: "Selecione um paciente válido.",
      profissionalId: "Selecione um profissional válido vinculado ao paciente.",
      servicoId: "Selecione um serviço válido.",
      salaId: "Selecione uma sala válida para o atendimento presencial.",
      inicio: "Informe uma data e horário válidos para a sessão.",
      duracaoMin: "A duração deve ser um número inteiro entre 5 e 240 minutos.",
      motivoExcecao: "A justificativa deve ter entre 10 e 200 caracteres.",
      linkTeleatendimento: "Informe um link HTTPS válido para a sessão online.",
      "regra.primeiraData": "Informe uma primeira data válida entre 1900 e 2099.",
      "regra.horario": "Informe um horário válido para a primeira sessão.",
      "regra.intervaloSemanas": "O intervalo deve ser de 1 a 12 semanas.",
      "regra.quantidade": "O máximo deve ser de 1 a 52 sessões.",
      "regra.ate":
        "A data final deve estar entre a primeira sessão e até 366 dias depois, até 2099.",
      regra: "Confira as datas e os limites da série semanal.",
    };
    const campos: Record<string, string> = {};
    for (const issue of e.issues) {
      const caminho = issue.path.join(".");
      if (mensagens[caminho]) campos[caminho] ??= mensagens[caminho];
    }
    return json(
      { erro: Object.values(campos)[0] ?? "Confira os campos do agendamento.", campos },
      400,
    );
  }
  return json(
    {
      erro: "Agendamento temporariamente indisponível. Seus dados foram preservados; tente novamente.",
    },
    503,
  );
}
export async function agendar(req: Request) {
  try {
    const ator = await autenticarRequest(req);
    const d = await lerMutacao(req);
    return json(await criarGestaoSessoes(obterBanco()).agendar(ator, d), 201);
  } catch (e) {
    return erro(e);
  }
}
export async function opcoes(req: Request) {
  try {
    const ator = await autenticarRequest(req);
    const d = await lerMutacao(req);
    return json(await criarGestaoSessoes(obterBanco()).opcoes(ator, d));
  } catch (e) {
    return erro(e);
  }
}
type Contexto = { params: Promise<{ id: string }> };
export async function consultar(req: Request, ctx: Contexto) {
  try {
    const ator = await autenticarRequest(req);
    return json(await criarGestaoSessoes(obterBanco()).consultar(ator, (await ctx.params).id));
  } catch (e) {
    return erro(e);
  }
}
export async function link(req: Request, ctx: Contexto) {
  try {
    const ator = await autenticarRequest(req);
    return json(await criarGestaoSessoes(obterBanco()).link(ator, (await ctx.params).id));
  } catch (e) {
    return erro(e);
  }
}

export async function operacao(req: Request, ctx: Contexto) {
  try {
    const ator = await autenticarRequest(req);
    return json(await criarOperacoesSessao(obterBanco()).consultar(ator, (await ctx.params).id));
  } catch (e) {
    return erro(e);
  }
}
export async function executar(req: Request, ctx: Contexto) {
  try {
    const ator = await autenticarRequest(req);
    const { usuarioEsperadoId, ...d } = z
      .object({
        usuarioEsperadoId: z
          .uuid()
          .transform((v) => v.toLowerCase())
          .optional(),
      })
      .passthrough()
      .parse(await lerMutacao(req));
    if (usuarioEsperadoId && usuarioEsperadoId !== ator.id) throw new AcessoNegado();
    return json(await criarOperacoesSessao(obterBanco()).executar(ator, (await ctx.params).id, d));
  } catch (e) {
    return erro(e);
  }
}

export async function previaSerie(req: Request) {
  try {
    const ator = await autenticarRequest(req);
    const d = await lerMutacao(req);
    return json(await criarGestaoRecorrencia(obterBanco()).previa(ator, d));
  } catch (e) {
    return erro(e);
  }
}
export async function criarSerie(req: Request) {
  try {
    const ator = await autenticarRequest(req);
    const d = z
      .strictObject({
        dados: pedidoSerieSchema,
        assinaturaPrevia: z.string().regex(/^[a-f0-9]{64}$/),
      })
      .parse(await lerMutacao(req));
    return json(
      await criarGestaoRecorrencia(obterBanco()).criar(ator, d.dados, d.assinaturaPrevia),
      201,
    );
  } catch (e) {
    return erro(e);
  }
}

export async function previaAlteracaoSerie(req: Request, ctx: Contexto) {
  try {
    const ator = await autenticarRequest(req);
    const dados = await lerMutacao(req);
    return json(await criarPreviaSucessao(obterBanco())(ator, (await ctx.params).id, dados));
  } catch (e) {
    return erro(e);
  }
}

export async function consultarSerie(req: Request, ctx: Contexto) {
  try {
    const ator = await autenticarRequest(req);
    return json(await criarConsultaSerie(obterBanco())(ator, (await ctx.params).id));
  } catch (e) {
    return erro(e);
  }
}
export async function confirmarSucessao(req: Request, ctx: Contexto) {
  try {
    const ator = await autenticarRequest(req);
    const dados = await lerMutacao(req);
    return json(await criarSucessaoSerie(obterBanco())(ator, (await ctx.params).id, dados), 201);
  } catch (e) {
    return erro(e);
  }
}
