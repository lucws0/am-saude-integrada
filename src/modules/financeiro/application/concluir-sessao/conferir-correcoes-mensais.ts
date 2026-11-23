import { z } from "zod";
import { Prisma, type PrismaClient } from "../../../../shared/database/generated/prisma/client";
import {
  autorizar,
  carregarSujeito,
  type Solicitante,
} from "../../../../shared/auth/policies/servidor";
import { AcessoNegado } from "../../../../shared/auth/policies/erros";
import { travarRazao, consultarSaldos } from "../recebiveis";
import { validarTransicao } from "../../../agenda/domain/estados";
import { ErroAgenda } from "../../../agenda/domain/configuracao";
type Tx = Prisma.TransactionClient;
export async function autorizarAdminCorrecaoMensal(tx: Tx, ator: Solicitante) {
  await autorizar(tx, ator, "financeiro", "alterar");
  await travarRazao(tx, ator.clinicaId);
  await autorizar(tx, ator, "financeiro", "alterar");
  if (!(await carregarSujeito(tx, ator)).perfis.includes("admin")) throw new AcessoNegado();
}
function destinos(s: { status: string; versao: number }) {
  if (s.versao < 2 || s.versao >= 2147483647) return [];
  return s.status === "compareceu"
    ? ["faltou", "cancelado"]
    : s.status === "faltou"
      ? ["compareceu", "cancelado"]
      : [];
}
function permiteAplicar(
  s: { status: string; inicio: Date; fim: Date; versao: number },
  destino: string,
) {
  if (!destinos(s).includes(destino)) return false;
  try {
    validarTransicao(
      s,
      {
        acao: "corrigir",
        status: destino,
        motivo: "Conferência administrativa da correção mensal",
      },
      true,
    );
    return true;
  } catch (e) {
    if (e instanceof ErroAgenda) return false;
    throw e;
  }
}
type LinhaAprovacao = {
  id: string;
  anteriorId: string | null;
  versaoSessao: number;
  anterior: string;
  destino: string;
  motivo: string;
  manterMensalidade: boolean;
  criadoEm: Date;
  autorizado: boolean;
  substituida: boolean;
};
async function aprovacoes(
  tx: Tx,
  ator: Solicitante,
  sessaoId: string,
  depois?: string,
  somenteAtual?: number,
) {
  if (
    depois &&
    !(await tx.ajusteOrigemMensal.findFirst({
      where: { id: depois, sessaoId, clinicaId: ator.clinicaId },
      select: { id: true },
    }))
  )
    throw new AcessoNegado();
  return tx.$queryRaw<
    LinhaAprovacao[]
  >`SELECT a.id,a."anteriorId",a."versaoSessao",a.anterior,a.destino,a.motivo,a."manterMensalidade",a."criadoEm",
 admin_correcao_mensal(a."autorizadorId",a."clinicaId") AS autorizado,
 EXISTS(SELECT 1 FROM "AjusteOrigemMensal" n WHERE n."anteriorId"=a.id) AS substituida
 FROM "AjusteOrigemMensal" a WHERE a."sessaoId"=${sessaoId}::uuid AND a."clinicaId"=${ator.clinicaId}::uuid
 ${somenteAtual !== undefined ? Prisma.sql`AND a."versaoSessao"=${somenteAtual} AND NOT EXISTS(SELECT 1 FROM "AjusteOrigemMensal" n WHERE n."anteriorId"=a.id)` : Prisma.empty}
 ${depois ? Prisma.sql`AND (a."criadoEm",a.id)<(SELECT c."criadoEm",c.id FROM "AjusteOrigemMensal" c WHERE c.id=${depois}::uuid)` : Prisma.empty}
 ORDER BY a."criadoEm" DESC,a.id DESC LIMIT ${somenteAtual !== undefined ? 1 : 21}`;
}
function projetarAprovacao(
  a: LinhaAprovacao,
  s: { status: string; inicio: Date; fim: Date; versao: number },
  comp: { id: string; efeito: string; versaoSessao: number; criadoEm: Date } | undefined,
) {
  const estado = comp
    ? ("aplicada" as const)
    : a.substituida
      ? ("substituida" as const)
      : a.versaoSessao !== s.versao || a.anterior !== s.status
        ? ("obsoleta" as const)
        : !a.autorizado
          ? ("autorizador_sem_permissao" as const)
          : ("pendente" as const);
  return {
    id: a.id,
    substituiId: a.anteriorId,
    versaoSessao: a.versaoSessao,
    anterior: a.anterior,
    destino: a.destino,
    motivo: a.motivo,
    manterMensalidade: a.manterMensalidade,
    criadoEm: a.criadoEm.toISOString(),
    estado,
    podeAplicar: estado === "pendente" && permiteAplicar(s, a.destino),
    compensacao: comp
      ? {
          id: comp.id,
          efeito: comp.efeito,
          versaoSessao: comp.versaoSessao,
          criadoEm: comp.criadoEm.toISOString(),
        }
      : null,
  };
}
async function contexto(tx: Tx, ator: Solicitante, sessaoId: string) {
  const o = await tx.origemFaturamentoSessao.findFirst({
    where: { sessaoId, clinicaId: ator.clinicaId, tipo: "mensalidade" },
    select: { competenciaMensalidadeId: true, cobrancaId: true },
  });
  if (!o?.competenciaMensalidadeId || !o.cobrancaId) throw new AcessoNegado();
  await tx.$queryRaw`SELECT id FROM "Sessao" WHERE id=${sessaoId}::uuid AND "clinicaId"=${ator.clinicaId}::uuid FOR SHARE`;
  const s = await tx.sessao.findFirstOrThrow({
    where: { id: sessaoId, clinicaId: ator.clinicaId },
    select: { id: true, inicio: true, fim: true, status: true, versao: true },
  });
  return { o, s };
}
export function criarConferenciaCorrecoesMensais(banco: PrismaClient) {
  return {
    async listar(ator: Solicitante, entrada: unknown) {
      const d = z
        .strictObject({ contratoId: z.uuid(), depois: z.uuid().optional() })
        .parse(entrada);
      return banco.$transaction(async (tx) => {
        await autorizarAdminCorrecaoMensal(tx, ator);
        if (
          !(await tx.contratoMensalidade.findFirst({
            where: { id: d.contratoId, clinicaId: ator.clinicaId },
            select: { id: true },
          }))
        )
          throw new AcessoNegado();
        if (d.depois) {
          const [cursor] = await tx.$queryRaw<
            { id: string }[]
          >`SELECT s.id FROM "Sessao" s JOIN "OrigemFaturamentoSessao" o ON o."sessaoId"=s.id JOIN "CompetenciaMensalidade" m ON m.id=o."competenciaMensalidadeId" WHERE s.id=${d.depois}::uuid AND o.tipo='mensalidade' AND o."clinicaId"=${ator.clinicaId}::uuid AND m."contratoId"=${d.contratoId}::uuid`;
          if (!cursor) throw new AcessoNegado();
        }
        const linhas = await tx.$queryRaw<
          {
            id: string;
            inicio: Date;
            fim: Date;
            status: string;
            versao: number;
            competencia: string;
          }[]
        >`
     SELECT s.id,s.inicio,s.fim,s.status,s.versao,m.competencia FROM "OrigemFaturamentoSessao" o JOIN "Sessao" s ON s.id=o."sessaoId" JOIN "CompetenciaMensalidade" m ON m.id=o."competenciaMensalidadeId"
     WHERE o.tipo='mensalidade' AND o."clinicaId"=${ator.clinicaId}::uuid AND s."clinicaId"=${ator.clinicaId}::uuid AND m."clinicaId"=${ator.clinicaId}::uuid AND m."contratoId"=${d.contratoId}::uuid
     ${d.depois ? Prisma.sql`AND (s.inicio,s.id)<(SELECT c.inicio,c.id FROM "Sessao" c WHERE c.id=${d.depois}::uuid)` : Prisma.empty}
     ORDER BY s.inicio DESC,s.id DESC LIMIT 21`;
        const pagina = linhas.slice(0, 20);
        return {
          itens: pagina.map((s) => ({
            id: s.id,
            inicio: s.inicio.toISOString(),
            fim: s.fim.toISOString(),
            status: s.status,
            versao: s.versao,
            competencia: s.competencia,
            destinosPermitidos: destinos(s),
          })),
          proximo: linhas.length > 20 ? pagina.at(-1)!.id : null,
        };
      });
    },
    async obter(ator: Solicitante, entrada: unknown) {
      const d = z.strictObject({ sessaoId: z.uuid() }).parse(entrada);
      return banco.$transaction(async (tx) => {
        await autorizarAdminCorrecaoMensal(tx, ator);
        const { s, o } = await contexto(tx, ator, d.sessaoId);
        const m = await tx.competenciaMensalidade.findFirstOrThrow({
          where: { id: o.competenciaMensalidadeId!, clinicaId: ator.clinicaId },
          select: { id: true, contratoId: true, competencia: true },
        });
        const c = await tx.contratoMensalidade.findFirstOrThrow({
          where: { id: m.contratoId, clinicaId: ator.clinicaId },
          select: { pacienteId: true, profissionalId: true, servicoId: true },
        });
        const p = await tx.paciente.findFirstOrThrow({
          where: { id: c.pacienteId, clinicaId: ator.clinicaId },
          select: { nome: true },
        });
        const profissional = await tx.profissional.findFirstOrThrow({
          where: { id: c.profissionalId, clinicaId: ator.clinicaId },
          select: { nome: true },
        });
        const servico = await tx.servico.findFirstOrThrow({
          where: { id: c.servicoId, clinicaId: ator.clinicaId },
          select: { nome: true },
        });
        const b = await tx.cobranca.findFirstOrThrow({
          where: { id: o.cobrancaId!, clinicaId: ator.clinicaId },
        });
        const saldo = (await consultarSaldos(tx, ator, [b])).saldos.get(b.id)!;
        const [a] = await aprovacoes(tx, ator, s.id, undefined, s.versao);
        const ultima = await tx.compensacaoOrigemMensal.findFirst({
          where: { sessaoId: s.id, clinicaId: ator.clinicaId },
          orderBy: { versaoSessao: "desc" },
          select: { id: true, efeito: true, versaoSessao: true, criadoEm: true },
        });
        return {
          sessao: {
            id: s.id,
            inicio: s.inicio.toISOString(),
            fim: s.fim.toISOString(),
            status: s.status,
            versao: s.versao,
          },
          pacienteNome: p.nome,
          profissionalNome: profissional.nome,
          servicoNome: servico.nome,
          mensalidade: {
            contratoId: m.contratoId,
            competenciaId: m.id,
            competencia: m.competencia,
            cobrancaId: b.id,
            valorCentavos: b.liquidoCentavos,
            vencimento: b.vencimento.toISOString().slice(0, 10),
            estado: saldo.estado,
            recebidoCentavos: saldo.recebidoCentavos,
            saldoCentavos: saldo.saldoCentavos,
          },
          destinosPermitidos: destinos(s),
          aprovacaoAtual: a ? projetarAprovacao(a, s, undefined) : null,
          ultimaCompensacao: ultima ? { ...ultima, criadoEm: ultima.criadoEm.toISOString() } : null,
        };
      });
    },
    async historico(ator: Solicitante, entrada: unknown) {
      const d = z.strictObject({ sessaoId: z.uuid(), depois: z.uuid().optional() }).parse(entrada);
      return banco.$transaction(async (tx) => {
        await autorizarAdminCorrecaoMensal(tx, ator);
        const { s } = await contexto(tx, ator, d.sessaoId);
        const linhas = await aprovacoes(tx, ator, s.id, d.depois),
          pagina = linhas.slice(0, 20);
        const comps = await tx.compensacaoOrigemMensal.findMany({
          where: {
            clinicaId: ator.clinicaId,
            sessaoId: s.id,
            ajusteId: { in: pagina.map((a) => a.id) },
          },
          select: { id: true, ajusteId: true, efeito: true, versaoSessao: true, criadoEm: true },
        });
        return {
          itens: pagina.map((a) =>
            projetarAprovacao(
              a,
              s,
              comps.find((c) => c.ajusteId === a.id),
            ),
          ),
          proximo: linhas.length > 20 ? pagina.at(-1)!.id : null,
        };
      });
    },
  };
}
