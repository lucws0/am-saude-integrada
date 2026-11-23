import { Prisma, type PrismaClient } from "../../../../shared/database/generated/prisma/client";
import type { Solicitante } from "../../../../shared/auth/policies/servidor";
import { AcessoNegado } from "../../../../shared/auth/policies/erros";
import { prepararConclusaoFinanceiraNaTransacao } from "./preparar";
import { consultarSaldos } from "../recebiveis";
import { ConflitoFaturamentoSessao } from "../../domain/concluir-sessao/decisao";
import {
  consultaConferenciaAvulsaSchema,
  classificarCandidataAvulsa,
} from "../../domain/concluir-sessao/conferencia-avulsa";

/** Leitura interna. O futuro comando deve reconferir e persistir sua decisão
 * na mesma transação; este resultado não é autorização ou token de emissão. */
export async function conferirAvulsaNaTransacao(
  tx: Prisma.TransactionClient,
  ator: Solicitante,
  entrada: unknown,
) {
  const d = consultaConferenciaAvulsaSchema.parse(entrada);
  const preparacao = await prepararConclusaoFinanceiraNaTransacao(tx, ator, d.eventoId);
  if (
    preparacao.tipo !== "verificar_outras_coberturas" ||
    preparacao.origemFaturamento ||
    preparacao.mensalidadePrevista ||
    preparacao.competenciaRegistrada
  )
    throw new ConflitoFaturamentoSessao(
      "O evento não está disponível para conferência avulsa. Confira cobertura, versão e compensações.",
    );
  const sessao = await tx.sessao.findFirstOrThrow({
    where: { id: preparacao.sessaoId, clinicaId: ator.clinicaId },
    select: {
      id: true,
      pacienteId: true,
      servicoId: true,
      profissionalId: true,
      inicio: true,
      fim: true,
      versao: true,
    },
  });
  // Não filtrar por data: o instante do snapshot define preço, não vincula a sessão.
  // Quitadas e canceladas também precisam aparecer para evitar reemissão por suposição.
  const base = Prisma.sql`FROM "ItemCobranca" i
    JOIN "Cobranca" c ON c.id=i."cobrancaId"
    JOIN "SnapshotPreco" p ON p.id=i."snapshotPrecoId"
    WHERE c."clinicaId"=${ator.clinicaId}::uuid AND p."clinicaId"=${ator.clinicaId}::uuid
    AND c."pacienteId"=${sessao.pacienteId}::uuid
    AND p."servicoId"=${sessao.servicoId}::uuid AND p."profissionalId"=${sessao.profissionalId}::uuid
    AND i."competenciaMensalidadeId" IS NULL
    ${d.itemCobrancaId ? Prisma.sql`AND i.id=${d.itemCobrancaId}::uuid` : Prisma.empty}
    AND NOT EXISTS(SELECT 1 FROM "OrigemFaturamentoSessao" origem WHERE origem."itemCobrancaId"=i.id)
    AND NOT EXISTS(SELECT 1 FROM "Pacote" pacote WHERE pacote."itemCobrancaId"=i.id)`;
  if (d.depois) {
    const [cursor] = await tx.$queryRaw<
      { id: string }[]
    >`SELECT i.id ${base} AND i.id=${d.depois}::uuid`;
    if (!cursor) throw new AcessoNegado();
  }
  const linhas = await tx.$queryRaw<
    {
      id: string;
      cobrancaId: string;
      valorCentavos: number;
      valorUnitarioCentavos: number;
      quantidade: number;
      totalItens: number;
    }[]
  >`SELECT i.id,i."cobrancaId",i."valorCentavos",i.quantidade,
    (p.conteudo->>'valorCentavos')::int AS "valorUnitarioCentavos",
    (SELECT count(*)::int FROM "ItemCobranca" todos WHERE todos."cobrancaId"=c.id) AS "totalItens"
    ${base}
    ${d.depois ? Prisma.sql`AND (c."criadoEm",c.id,i.ordem)<(SELECT anterior."criadoEm",anterior.id,item.ordem FROM "ItemCobranca" item JOIN "Cobranca" anterior ON anterior.id=item."cobrancaId" WHERE item.id=${d.depois}::uuid)` : Prisma.empty}
    ORDER BY c."criadoEm" DESC,c.id DESC,i.ordem DESC LIMIT 21`;
  if (d.itemCobrancaId && !linhas.length) throw new AcessoNegado();
  const pagina = linhas.slice(0, 20);
  const cobrancas = await tx.cobranca.findMany({
    where: { clinicaId: ator.clinicaId, id: { in: [...new Set(pagina.map((i) => i.cobrancaId))] } },
  });
  const { saldos, hoje } = await consultarSaldos(tx, ator, cobrancas);
  return {
    tipo: "conferencia_avulsa_pendente" as const,
    eventoId: d.eventoId,
    sessao: { ...sessao, inicio: sessao.inicio.toISOString(), fim: sessao.fim.toISOString() },
    emissaoAutomaticaAutorizada: false as const,
    dataReferencia: hoje,
    candidatas: {
      // Uma página posterior vazia não significa ausência de candidatas no contexto.
      existemNoContexto: !!d.depois || linhas.length > 0,
      itens: pagina.map((i) => {
        const c = cobrancas.find((c) => c.id === i.cobrancaId)!;
        const saldo = saldos.get(c.id)!;
        return {
          itemId: i.id,
          cobrancaId: c.id,
          quantidade: i.quantidade,
          totalItens: i.totalItens,
          valorItemCentavos: i.valorCentavos,
          valorUnitarioCentavos: i.valorUnitarioCentavos,
          ...classificarCandidataAvulsa({
            quantidade: i.quantidade,
            totalItens: i.totalItens,
            estado: saldo.estado,
          }),
          cobranca: {
            criadoEm: c.criadoEm.toISOString(),
            vencimento: c.vencimento.toISOString().slice(0, 10),
            brutoCentavos: c.brutoCentavos,
            descontoCentavos: c.descontoCentavos,
            liquidoCentavos: c.liquidoCentavos,
            recebidoCentavos: saldo.recebidoCentavos,
            saldoCentavos: saldo.saldoCentavos,
            estado: saldo.estado,
            pagador: c.responsavelId
              ? { tipo: "responsavel" as const, responsavelId: c.responsavelId }
              : { tipo: "paciente" as const, pacienteId: c.pacienteId },
          },
        };
      }),
      proximo: linhas.length > 20 ? pagina.at(-1)!.id : null,
    },
  };
}
export function criarConferenciaAvulsa(banco: PrismaClient) {
  return (ator: Solicitante, entrada: unknown) =>
    banco.$transaction((tx) => conferirAvulsaNaTransacao(tx, ator, entrada));
}
