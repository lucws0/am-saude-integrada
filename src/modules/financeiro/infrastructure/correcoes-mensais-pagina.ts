import "server-only";
import { notFound } from "next/navigation";
import { z } from "zod";
import { obterBanco } from "../../../shared/database/client";
import type { Solicitante } from "../../../shared/auth/policies/servidor";
import { AcessoNegado } from "../../../shared/auth/policies/erros";
import {
  autorizarAdminCorrecaoMensal,
  criarConferenciaCorrecoesMensais,
} from "../application/concluir-sessao/conferir-correcoes-mensais";
import { criarConsultaMensalidades } from "../application/mensalidades/consultas";

export async function carregarConferenciaMensal(
  ator: Solicitante,
  parametros: Record<string, string | string[] | undefined>,
) {
  const banco = obterBanco();
  try {
    // Autorizar antes de interpretar identificadores ou buscar qualquer contrato.
    await banco.$transaction((tx) => autorizarAdminCorrecaoMensal(tx, ator));
    const q = z
      .strictObject({
        contrato: z.uuid().optional(),
        contratosDepois: z.uuid().optional(),
        sessoesDepois: z.uuid().optional(),
        sessao: z.uuid().optional(),
        historicoDepois: z.uuid().optional(),
      })
      .safeParse(parametros);
    if (!q.success) return { invalido: true as const };
    const d = q.data;
    if (
      (d.sessoesDepois && !d.contrato) ||
      (d.sessao && !d.contrato) ||
      (d.historicoDepois && !d.sessao)
    )
      return { invalido: true as const };
    const contratos = criarConsultaMensalidades(banco);
    const conferencia = criarConferenciaCorrecoesMensais(banco);
    const lista = await contratos.listar(ator, { depois: d.contratosDepois });
    const contrato = d.contrato ? await contratos.obter(ator, { id: d.contrato }) : null;
    const sessoes = contrato
      ? await conferencia.listar(ator, { contratoId: contrato.id, depois: d.sessoesDepois })
      : null;
    const detalhe = d.sessao ? await conferencia.obter(ator, { sessaoId: d.sessao }) : null;
    if (detalhe && detalhe.mensalidade.contratoId !== contrato?.id) throw new AcessoNegado();
    const historico = detalhe
      ? await conferencia.historico(ator, {
          sessaoId: detalhe.sessao.id,
          depois: d.historicoDepois,
        })
      : null;
    const clinica = await banco.clinica.findUniqueOrThrow({
      where: { id: ator.clinicaId },
      select: { fusoHorario: true },
    });
    await banco.$transaction((tx) => autorizarAdminCorrecaoMensal(tx, ator));
    return {
      invalido: false as const,
      lista,
      contrato,
      sessoes,
      detalhe,
      historico,
      fuso: clinica.fusoHorario,
      usuarioId: ator.id,
      parametros: d,
    };
  } catch (e) {
    if (e instanceof AcessoNegado) notFound();
    throw e;
  }
}
