import "server-only";
import { z } from "zod";
import { obterBanco } from "../../../shared/database/client";
import { autenticarRequest } from "../../../shared/auth/http";
import { SessaoInvalida } from "../../../shared/auth/servico";
import { AcessoNegado } from "../../../shared/auth/policies/erros";
import { ErroHttp, headersPrivados, lerMutacao } from "../../../shared/auth/mutacao";
import { ConflitoPaciente, PacienteNaoEncontrado } from "../domain/paciente";
import { criarGestaoPacientes } from "../application/pacientes";
import { criarGestaoComplementos } from "../application/complementos";
import { ErroComplemento } from "../application/representacao";
import { criarGestaoVinculos } from "../application/vinculos";
import { criarConsultaArquivosHistorico } from "../application/arquivos-historico";
import { obterServicoAnexos } from "../../../shared/storage/servidor";
import { respostaDownload } from "../../../shared/storage/anexos";
const json = (dados: unknown, status = 200) =>
  Response.json(dados, { status, headers: headersPrivados });
function erroHttp(e: unknown) {
  if (e instanceof SessaoInvalida) return json({ erro: "Sessão inválida ou expirada." }, 401);
  if (e instanceof AcessoNegado) return json({ erro: e.message }, 403);
  if (e instanceof PacienteNaoEncontrado) return json({ erro: e.message }, 404);
  if (e instanceof ConflitoPaciente) return json({ erro: e.message, codigo: e.codigo }, 409);
  if (e instanceof ErroHttp) return json({ erro: e.message }, e.status);
  if (e instanceof ErroComplemento) return json({ erro: e.message, codigo: e.codigo }, 400);
  if (e instanceof z.ZodError)
    return json(
      {
        erro: "Confira os campos informados.",
        campos: Object.fromEntries(
          e.issues.filter((i) => typeof i.path[0] === "string").map((i) => [i.path[0], i.message]),
        ),
      },
      400,
    );
  return json({ erro: "Cadastro temporariamente indisponível. Tente novamente." }, 503);
}
export async function listarPacientes(req: Request) {
  try {
    const ator = await autenticarRequest(req);
    const params = new URL(req.url).searchParams;
    if ([...params.keys()].some((k) => !["situacao", "depois"].includes(k)))
      throw new ErroHttp(400, "Use a busca protegida para localizar pacientes.");
    return json(await criarGestaoPacientes(obterBanco()).listar(ator, Object.fromEntries(params)));
  } catch (e) {
    return erroHttp(e);
  }
}
export async function buscarPacientes(req: Request) {
  try {
    const ator = await autenticarRequest(req);
    return json(await criarGestaoPacientes(obterBanco()).listar(ator, await lerMutacao(req)));
  } catch (e) {
    return erroHttp(e);
  }
}
export async function cadastrarPaciente(req: Request) {
  try {
    const ator = await autenticarRequest(req);
    return json(
      { paciente: await criarGestaoPacientes(obterBanco()).criar(ator, await lerMutacao(req)) },
      201,
    );
  } catch (e) {
    return erroHttp(e);
  }
}
type Contexto = { params: Promise<{ id: string }> };
export async function consultarPaciente(req: Request, contexto: Contexto) {
  try {
    const ator = await autenticarRequest(req);
    const p = await criarGestaoPacientes(obterBanco()).consultar(ator, (await contexto.params).id);
    if (!p) throw new PacienteNaoEncontrado();
    return json({ paciente: p });
  } catch (e) {
    return erroHttp(e);
  }
}
export async function editarPaciente(req: Request, contexto: Contexto) {
  try {
    const ator = await autenticarRequest(req);
    return json({
      paciente: await criarGestaoPacientes(obterBanco()).editar(
        ator,
        (await contexto.params).id,
        await lerMutacao(req),
      ),
    });
  } catch (e) {
    return erroHttp(e);
  }
}
export async function arquivarPaciente(req: Request, contexto: Contexto) {
  try {
    const ator = await autenticarRequest(req);
    return json({
      paciente: await criarGestaoPacientes(obterBanco()).arquivar(
        ator,
        (await contexto.params).id,
        await lerMutacao(req),
      ),
    });
  } catch (e) {
    return erroHttp(e);
  }
}
export async function consultarComplementos(req: Request, contexto: Contexto) {
  try {
    const ator = await autenticarRequest(req);
    return json(
      await criarGestaoComplementos(obterBanco()).consultar(ator, (await contexto.params).id),
    );
  } catch (e) {
    return erroHttp(e);
  }
}
export async function alterarComplementos(req: Request, contexto: Contexto) {
  try {
    const ator = await autenticarRequest(req);
    return json(
      await criarGestaoComplementos(obterBanco()).alterar(
        ator,
        (await contexto.params).id,
        await lerMutacao(req),
      ),
    );
  } catch (e) {
    return erroHttp(e);
  }
}

export async function consultarVinculos(req: Request, contexto: Contexto) {
  try {
    const ator = await autenticarRequest(req);
    const parametros = new URL(req.url).searchParams;
    return json(
      await criarGestaoVinculos(obterBanco()).consultar(
        ator,
        (await contexto.params).id,
        Object.fromEntries(parametros),
      ),
    );
  } catch (e) {
    return erroHttp(e);
  }
}
export async function alterarVinculos(req: Request, contexto: Contexto) {
  try {
    const ator = await autenticarRequest(req);
    return json(
      await criarGestaoVinculos(obterBanco()).alterar(
        ator,
        (await contexto.params).id,
        await lerMutacao(req),
      ),
    );
  } catch (e) {
    return erroHttp(e);
  }
}
export async function profissionaisVinculo(req: Request, contexto: Contexto) {
  try {
    const ator = await autenticarRequest(req);
    return json(
      await criarGestaoVinculos(obterBanco()).profissionais(
        ator,
        (await contexto.params).id,
        await lerMutacao(req),
      ),
    );
  } catch (e) {
    return erroHttp(e);
  }
}

export async function listarAnexosPaciente(req: Request, contexto: Contexto) {
  try {
    const ator = await autenticarRequest(req);
    return json(
      await criarConsultaArquivosHistorico(obterBanco()).anexos(
        ator,
        (await contexto.params).id,
        Object.fromEntries(new URL(req.url).searchParams),
      ),
    );
  } catch (e) {
    return erroHttp(e);
  }
}
export async function baixarAnexoPaciente(
  req: Request,
  contexto: { params: Promise<{ id: string; anexoId: string }> },
) {
  try {
    const ator = await autenticarRequest(req);
    if (new URL(req.url).search)
      throw new ErroHttp(400, "Download não aceita parâmetros adicionais.");
    const { id, anexoId } = await contexto.params;
    const anexo = await criarConsultaArquivosHistorico(obterBanco(), obterServicoAnexos).baixar(
      ator,
      id,
      anexoId,
    );
    const resposta = respostaDownload(anexo);
    resposta.headers.set("Referrer-Policy", "no-referrer");
    return resposta;
  } catch (e) {
    return erroHttp(e);
  }
}
export async function listarHistoricoPaciente(req: Request, contexto: Contexto) {
  try {
    const ator = await autenticarRequest(req);
    return json(
      await criarConsultaArquivosHistorico(obterBanco()).historico(
        ator,
        (await contexto.params).id,
        Object.fromEntries(new URL(req.url).searchParams),
      ),
    );
  } catch (e) {
    return erroHttp(e);
  }
}
