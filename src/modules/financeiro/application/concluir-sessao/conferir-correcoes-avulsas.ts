import { z } from "zod";
import { Prisma, type PrismaClient } from "../../../../shared/database/generated/prisma/client";
import type { Solicitante } from "../../../../shared/auth/policies/servidor";
import { AcessoNegado } from "../../../../shared/auth/policies/erros";
import { prepararCancelamentoAvulsa } from "./cancelar-avulsa";
import { conferirRecebimentosAvulsaNaTransacao } from "./conferir-recebimentos-avulsa";
import { consultarSaldos } from "../recebiveis";
import { ConflitoFaturamentoSessao } from "../../domain/concluir-sessao/decisao";
import { validarTransicao } from "../../../agenda/domain/estados";
import { ErroAgenda } from "../../../agenda/domain/configuracao";
const uuid = z.uuid().transform((s) => s.toLowerCase());
type Aprovacao = {
  id: string;
  tipo: string;
  destino: string | null;
  motivo: string;
  autorizado: boolean;
  usada: boolean;
  compensacaoId: string | null;
  valor: number | null;
  quantidade: number | null;
};
export function criarConferenciaCorrecoesAvulsas(banco: PrismaClient) {
  return {
    async listar(ator: Solicitante, entrada: unknown) {
      const d = z.strictObject({ depois: uuid.optional() }).parse(entrada);
      return banco.$transaction(async (tx) => {
        await prepararCancelamentoAvulsa(tx, ator);
        if (
          d.depois &&
          !(await tx.origemFaturamentoSessao.findFirst({
            where: { sessaoId: d.depois, clinicaId: ator.clinicaId, tipo: "avulsa" },
            select: { sessaoId: true },
          }))
        )
          throw new AcessoNegado();
        const linhas = await tx.$queryRaw<
          {
            id: string;
            inicio: Date;
            status: string;
            pacienteNome: string;
            profissionalNome: string;
          }[]
        >`SELECT s.id,s.inicio,s.status,p.nome "pacienteNome",f.nome "profissionalNome" FROM "OrigemFaturamentoSessao" o JOIN "Sessao" s ON s.id=o."sessaoId" JOIN "Paciente" p ON p.id=s."pacienteId" JOIN "Profissional" f ON f.id=s."profissionalId" WHERE o.tipo='avulsa' AND o."clinicaId"=${ator.clinicaId}::uuid AND s."clinicaId"=${ator.clinicaId}::uuid ${d.depois ? Prisma.sql`AND (s.inicio,s.id)<(SELECT inicio,id FROM "Sessao" WHERE id=${d.depois}::uuid)` : Prisma.empty} ORDER BY s.inicio DESC,s.id DESC LIMIT 21`;
        const { fusoHorario } = await tx.clinica.findUniqueOrThrow({
          where: { id: ator.clinicaId },
          select: { fusoHorario: true },
        });
        const pagina = linhas.slice(0, 20);
        return {
          fuso: fusoHorario,
          itens: pagina.map((s) => ({ ...s, inicio: s.inicio.toISOString() })),
          proximo: linhas.length > 20 ? pagina.at(-1)!.id : null,
        };
      });
    },
    async obter(ator: Solicitante, entrada: unknown) {
      const d = z.strictObject({ sessaoId: uuid }).parse(entrada);
      return banco.$transaction(
        async (tx) => {
          await prepararCancelamentoAvulsa(tx, ator);
          const o = await tx.origemFaturamentoSessao.findFirst({
            where: { sessaoId: d.sessaoId, clinicaId: ator.clinicaId, tipo: "avulsa" },
            select: { cobrancaId: true },
          });
          if (!o?.cobrancaId) throw new AcessoNegado();
          await tx.$queryRaw`SELECT id FROM "Sessao" WHERE id=${d.sessaoId}::uuid FOR SHARE`;
          const s = await tx.sessao.findFirstOrThrow({
            where: { id: d.sessaoId, clinicaId: ator.clinicaId },
            select: {
              id: true,
              inicio: true,
              fim: true,
              status: true,
              versao: true,
              pacienteId: true,
              profissionalId: true,
              servicoId: true,
            },
          });
          const paciente = await tx.paciente.findUniqueOrThrow({
            where: { id: s.pacienteId },
            select: { nome: true },
          });
          const profissional = await tx.profissional.findUniqueOrThrow({
            where: { id: s.profissionalId },
            select: { nome: true },
          });
          const servico = await tx.servico.findUniqueOrThrow({
            where: { id: s.servicoId },
            select: { nome: true },
          });
          const clinica = await tx.clinica.findUniqueOrThrow({
            where: { id: ator.clinicaId },
            select: { fusoHorario: true },
          });
          const c = await tx.cobranca.findFirstOrThrow({
            where: { id: o.cobrancaId, clinicaId: ator.clinicaId },
          });
          const { saldos } = await consultarSaldos(tx, ator, [c]);
          const saldo = saldos.get(c.id)!;
          const comp = await tx.compensacaoOrigemAvulsa.findFirst({
            where: { sessaoId: s.id, clinicaId: ator.clinicaId },
            orderBy: { versaoSessao: "desc" },
            select: { efeito: true, versaoSessao: true, criadoEm: true },
          });
          const aprovacoes = await tx.$queryRaw<Aprovacao[]>`
        SELECT a.id,'cobertura' AS tipo,a.destino,a.motivo,admin_correcao_avulsa(a."autorizadorId",a."clinicaId") autorizado,EXISTS(SELECT 1 FROM "CompensacaoOrigemAvulsa" x WHERE x."ajusteId"=a.id) usada,NULL::uuid "compensacaoId",NULL::integer valor,NULL::integer quantidade FROM "AjusteOrigemAvulsa" a WHERE a."sessaoId"=${s.id}::uuid AND a."clinicaId"=${ator.clinicaId}::uuid AND a."versaoSessao"=${s.versao} AND NOT EXISTS(SELECT 1 FROM "AjusteOrigemAvulsa" n WHERE n."anteriorId"=a.id)
        UNION ALL SELECT a.id,'sem_recebimentos',NULL,a.motivo,admin_correcao_avulsa(a."autorizadorId",a."clinicaId"),EXISTS(SELECT 1 FROM "CancelamentoOrigemAvulsa" x WHERE x."aprovacaoId"=a.id),a."compensacaoId",a."valorConferidoCentavos",NULL FROM "AprovacaoCancelamentoAvulsa" a WHERE a."sessaoId"=${s.id}::uuid AND a."clinicaId"=${ator.clinicaId}::uuid AND a."versaoSessao"=${s.versao} AND NOT EXISTS(SELECT 1 FROM "AprovacaoCancelamentoAvulsa" n WHERE n."anteriorId"=a.id)
        UNION ALL SELECT a.id,'recebimentos',NULL,a.motivo,admin_correcao_avulsa(a."autorizadorId",a."clinicaId"),EXISTS(SELECT 1 FROM "CancelamentoRecebidoAvulsa" x WHERE x."aprovacaoId"=a.id),a."compensacaoId",a."valorConferidoCentavos",a."quantidadePagamentos" FROM "AprovacaoCancelamentoRecebido" a WHERE a."sessaoId"=${s.id}::uuid AND a."clinicaId"=${ator.clinicaId}::uuid AND a."versaoSessao"=${s.versao} AND NOT EXISTS(SELECT 1 FROM "AprovacaoCancelamentoRecebido" n WHERE n."anteriorId"=a.id)`;
          let recebimentos: Awaited<
            ReturnType<typeof conferirRecebimentosAvulsaNaTransacao>
          > | null = null;
          let bloqueio =
            "Corrija a presença mantendo a cobrança antes de conferir o cancelamento financeiro.";
          if (saldo.estado === "cancelado")
            bloqueio =
              "Cobrança cancelada. Histórico preservado; nenhuma nova operação disponível.";
          else if (["faltou", "cancelado"].includes(s.status) && comp?.versaoSessao === s.versao) {
            try {
              recebimentos = await conferirRecebimentosAvulsaNaTransacao(tx, ator, {
                sessaoId: s.id,
              });
              bloqueio = "";
            } catch (e) {
              if (!(e instanceof ConflitoFaturamentoSessao)) throw e;
              bloqueio = e.message;
            }
          }
          const modo =
            recebimentos?.classificacao === "sem_recebimento"
              ? "sem_recebimentos"
              : recebimentos?.classificacao === "historico_totalmente_estornado"
                ? "recebimentos"
                : null;
          if (recebimentos && !modo)
            bloqueio =
              "Recebimentos ativos ou compartilhados exigem conciliação específica. Cancelamento bloqueado.";
          const destinos =
            saldo.estado === "cancelado"
              ? []
              : (s.status === "compareceu"
                  ? ["faltou", "cancelado"]
                  : s.status === "faltou"
                    ? ["compareceu", "cancelado"]
                    : []
                ).filter((status) => {
                  try {
                    validarTransicao(
                      s,
                      {
                        acao: "corrigir",
                        status,
                        motivo: "Conferência administrativa de correção avulsa",
                      },
                      true,
                    );
                    return true;
                  } catch (e) {
                    if (e instanceof ErroAgenda) return false;
                    throw e;
                  }
                });
          const atual = async (tipo: string) => {
            const a = aprovacoes.find((a) => a.tipo === tipo);
            if (!a) return null;
            const declaracoes =
              tipo === "recebimentos"
                ? await tx.conciliacaoPagamentoAvulsa.findMany({
                    where: { aprovacaoId: a.id },
                    select: {
                      pagamentoId: true,
                      estornoId: true,
                      valorAlocadoCentavos: true,
                      disposicao: true,
                      referencia: true,
                    },
                    orderBy: { pagamentoId: "asc" },
                  })
                : [];
            const confere =
              tipo === "cobertura"
                ? !!a.destino && destinos.includes(a.destino)
                : tipo === modo &&
                  recebimentos?.compensacaoId === a.compensacaoId &&
                  c.liquidoCentavos === a.valor &&
                  (tipo !== "recebimentos" ||
                    (a.quantidade === recebimentos.pagamentos.length &&
                      declaracoes.length === a.quantidade &&
                      recebimentos.pagamentos.every((p) =>
                        declaracoes.some(
                          (l) =>
                            l.pagamentoId === p.pagamentoId &&
                            l.estornoId === p.estorno?.id &&
                            l.valorAlocadoCentavos === p.valorAlocadoCentavos,
                        ),
                      )));
            return {
              id: a.id,
              destino: a.destino,
              motivo: a.motivo,
              declaracoes: declaracoes.map(({ pagamentoId, disposicao, referencia }) => ({
                pagamentoId,
                disposicao,
                referencia,
              })),
              estado: a.usada
                ? "aplicada"
                : !a.autorizado
                  ? "autorizador_sem_permissao"
                  : !confere
                    ? "conferencia_alterada"
                    : "pendente",
              podeAplicar: !a.usada && a.autorizado && confere && saldo.estado !== "cancelado",
            };
          };
          return {
            sessao: {
              id: s.id,
              inicio: s.inicio.toISOString(),
              fim: s.fim.toISOString(),
              status: s.status,
              versao: s.versao,
            },
            pacienteNome: paciente.nome,
            profissionalNome: profissional.nome,
            servicoNome: servico.nome,
            fuso: clinica.fusoHorario,
            cobranca: { id: c.id, liquidoCentavos: c.liquidoCentavos, ...saldo },
            ultimaCompensacao: comp ? { ...comp, criadoEm: comp.criadoEm.toISOString() } : null,
            destinos,
            bloqueio,
            modoCancelamento: modo,
            recebimentos,
            cobertura: await atual("cobertura"),
            cancelamento: modo
              ? await atual(modo)
              : ((await atual("recebimentos")) ?? (await atual("sem_recebimentos"))),
          };
        },
        { timeout: 20000 },
      );
    },
  };
}
export type DetalheCorrecaoAvulsa = Awaited<
  ReturnType<ReturnType<typeof criarConferenciaCorrecoesAvulsas>["obter"]>
>;
