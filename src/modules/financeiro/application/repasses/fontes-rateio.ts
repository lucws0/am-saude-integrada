import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { condicoesMensaisSchema } from "../../domain/repasses/condicoes-mensais";
import { z } from "zod";
import type { Prisma, PrismaClient } from "../../../../shared/database/generated/prisma/client";
import { autorizar, type Solicitante } from "../../../../shared/auth/policies/servidor";
import { AcessoNegado } from "../../../../shared/auth/policies/erros";
import { travarRazao } from "../recebiveis";
import { saldoUnidadesPacote } from "../creditos-pacotes";
import { centavosSchema, regraRepasseSchema, type RegraRepasse } from "../../domain/precos";

const consulta = z.strictObject({ cobrancaId: z.uuid().transform((v) => v.toLowerCase()) });
const snapshotSchema = z.object({
  formato: z.literal(1),
  moeda: z.literal("BRL"),
  instante: z.iso.datetime({ offset: true }),
  clinicaId: z.uuid(),
  regraPrecoId: z.uuid(),
  profissionalId: z.uuid(),
  servicoId: z.uuid(),
  valorCentavos: centavosSchema,
  repasse: regraRepasseSchema,
});
type Vinculo = {
  referenciaId: string;
  sessaoId: string;
  movimento: string;
  sequencia: number | null;
  versaoOrigem: number | null;
  profissionalId: string | null;
  status: string | null;
  versaoSessao: number | null;
  contextoConferido: boolean;
};
type FonteRateio =
  | {
      modalidade: "pacote";
      pacoteId: string;
      quantidade: number;
      quantidadeSemConsumo: number;
      profissionalContratadoId: string;
      servicoId: string;
      iniciaEm: string;
      validadeAte: string | null;
      snapshotId: string | null;
      snapshotConferido: boolean;
      regraComissaoVenda: RegraRepasse | null;
      valorUnitarioCentavos: number | null;
      saldo: Awaited<ReturnType<typeof saldoUnidadesPacote>>;
      sequenciaRazao: number;
      vinculosCompletos: boolean;
      vinculos: Vinculo[] | null;
    }
  | {
      modalidade: "mensalidade";
      competenciaId: string;
      contratoId: string;
      competencia: string;
      iniciaEm: string;
      terminaEm: string;
      profissionalContratadoId: string | null;
      servicoId: string | null;
      quantidade: number | null;
      regraComissaoVenda: null;
      condicoesMensais: {
        id: string;
        versao: number;
        politicaId: string;
        orcamento: z.output<typeof condicoesMensaisSchema>["orcamento"];
      } | null;
      vinculosCompletos: boolean;
      vinculos: Vinculo[] | null;
    };
/** Fontes mínimas para futura composição aprovada. Não concede direito nem saldo liquidável. */
export function criarConferenciaFontesRateio(banco: PrismaClient) {
  return (ator: Solicitante, entrada: unknown) =>
    banco.$transaction((tx) => conferirFontesRateioNaTransacao(tx, ator, entrada), {
      timeout: 20000,
    });
}
export async function conferirFontesRateioNaTransacao(
  tx: Prisma.TransactionClient,
  ator: Solicitante,
  entrada: unknown,
) {
  await autorizar(tx, ator, "financeiro", "ler");
  const { cobrancaId } = consulta.parse(entrada);
  await travarRazao(tx, ator.clinicaId);
  await autorizar(tx, ator, "financeiro", "ler");
  const c = await tx.cobranca.findFirst({
    where: { id: cobrancaId, clinicaId: ator.clinicaId },
    select: {
      id: true,
      pacienteId: true,
      brutoCentavos: true,
      descontoCentavos: true,
      liquidoCentavos: true,
    },
  });
  if (!c) throw new AcessoNegado();
  const restricoes: string[] = [];
  const cancelada = !!(await tx.cancelamentoCobranca.findFirst({
    where: { cobrancaId, clinicaId: ator.clinicaId },
    select: { id: true },
  }));
  if (cancelada) restricoes.push("cobranca_cancelada");
  const [soma] = await tx.$queryRaw<
    { recebido: bigint }[]
  >`SELECT COALESCE(SUM(recebido_liquido_alocacao(a.id)),0)::bigint recebido
    FROM "AlocacaoPagamento" a JOIN "Pagamento" p ON p.id=a."pagamentoId" AND p."clinicaId"=${ator.clinicaId}::uuid
    WHERE a."cobrancaId"=${c.id}::uuid AND NOT EXISTS(SELECT 1 FROM "EstornoPagamento" e WHERE e."pagamentoId"=p.id AND e."clinicaId"=p."clinicaId")`;
  const recebidoCentavos = centavosSchema.parse(Number(soma.recebido));
  if (recebidoCentavos > c.liquidoCentavos)
    throw new Error("Recebimento incompatível com a fonte de rateio.");
  const itens = await tx.itemCobranca.findMany({
    where: { cobrancaId },
    orderBy: { ordem: "asc" },
    take: 2,
    select: {
      id: true,
      snapshotPrecoId: true,
      competenciaMensalidadeId: true,
      quantidade: true,
      valorCentavos: true,
    },
  });
  const item = itens.length === 1 ? itens[0] : null;
  const pacote = item
    ? await tx.pacote.findFirst({ where: { clinicaId: ator.clinicaId, itemCobrancaId: item.id } })
    : null;
  const mensal = item?.competenciaMensalidadeId
    ? await tx.competenciaMensalidade.findFirst({
        where: { id: item.competenciaMensalidadeId, clinicaId: ator.clinicaId },
      })
    : null;
  const modalidade =
    pacote && item?.competenciaMensalidadeId === null
      ? "pacote"
      : mensal && !pacote
        ? "mensalidade"
        : null;
  if (!item || !modalidade) restricoes.push("estrutura_nao_suportada");
  if (
    item &&
    (item.valorCentavos !== c.brutoCentavos ||
      c.brutoCentavos - c.descontoCentavos !== c.liquidoCentavos)
  )
    restricoes.push("totais_incompativeis");
  // Desconto entre unidades requer uma alocação aprovada, não divisão implícita nesta consulta.
  if (c.descontoCentavos !== 0) restricoes.push("desconto_requer_composicao");
  const politica = modalidade
    ? await tx.politicaRateioRepasse.findFirst({
        where: { clinicaId: ator.clinicaId, modalidade },
        orderBy: { versao: "desc" },
        select: { id: true, versao: true },
      })
    : null;
  if (modalidade && !politica) restricoes.push("politica_ausente");
  let fonte: FonteRateio | null = null;
  if (modalidade === "pacote" && pacote && item) {
    const snapshot = item.snapshotPrecoId
      ? await tx.snapshotPreco.findFirst({
          where: { id: item.snapshotPrecoId, clinicaId: ator.clinicaId },
          select: {
            id: true,
            regraPrecoId: true,
            profissionalId: true,
            servicoId: true,
            conteudo: true,
          },
        })
      : null;
    const parsed = snapshotSchema.safeParse(snapshot?.conteudo);
    const preco = parsed.success ? parsed.data : null;
    const snapshotConferido = !!(
      snapshot &&
      preco &&
      preco.clinicaId === ator.clinicaId &&
      preco.regraPrecoId === snapshot.regraPrecoId &&
      preco.profissionalId === snapshot.profissionalId &&
      preco.servicoId === snapshot.servicoId &&
      snapshot.profissionalId === pacote.profissionalId &&
      snapshot.servicoId === pacote.servicoId &&
      pacote.pacienteId === c.pacienteId &&
      pacote.quantidade === item.quantidade &&
      (preco.repasse.tipo !== "fixo" || preco.repasse.valorCentavos <= preco.valorCentavos) &&
      BigInt(preco.valorCentavos) * BigInt(pacote.quantidade) === BigInt(item.valorCentavos)
    );
    if (!snapshotConferido) restricoes.push("snapshot_incompativel");
    const saldo = await saldoUnidadesPacote(tx, pacote);
    const ultima = await tx.movimentoPacote.findFirst({
      where: { pacoteId: pacote.id, clinicaId: ator.clinicaId },
      orderBy: { sequencia: "desc" },
      select: { sequencia: true },
    });
    const vinculos = await tx.$queryRaw<
      Vinculo[]
    >`SELECT m.id AS "referenciaId",m."sessaoId",m.tipo AS movimento,m.sequencia,
      o."versaoSessao" AS "versaoOrigem",s."profissionalId",s.status,s.versao AS "versaoSessao",
      (s.id IS NOT NULL AND s."pacienteId"=${pacote.pacienteId}::uuid AND s."servicoId"=${pacote.servicoId}::uuid AND s."profissionalId"=${pacote.profissionalId}::uuid
        AND (m.tipo='reserva' OR (o.tipo='pacote' AND o."pacoteId"=m."pacoteId" AND o."consumoId"=m.id AND o."versaoSessao"=s.versao))) IS TRUE AS "contextoConferido"
      FROM (SELECT DISTINCT ON ("sessaoId") id,"sessaoId","pacoteId","clinicaId",tipo,sequencia FROM "MovimentoPacote"
        WHERE "pacoteId"=${pacote.id}::uuid AND "clinicaId"=${ator.clinicaId}::uuid AND "sessaoId" IS NOT NULL ORDER BY "sessaoId",sequencia DESC) m
      LEFT JOIN "Sessao" s ON s.id=m."sessaoId" AND s."clinicaId"=m."clinicaId"
      LEFT JOIN "OrigemFaturamentoSessao" o ON o."sessaoId"=m."sessaoId" AND o."clinicaId"=m."clinicaId"
      WHERE m.tipo IN ('reserva','consumo') ORDER BY m.id LIMIT 501`;
    const completos =
      vinculos.length <= 500 && vinculos.length === saldo.reservadas + saldo.consumidas;
    if (!completos) restricoes.push("vinculos_incompletos");
    if (vinculos.some((v) => !v.contextoConferido)) restricoes.push("sessao_requer_conferencia");
    fonte = {
      modalidade,
      pacoteId: pacote.id,
      quantidade: pacote.quantidade,
      quantidadeSemConsumo: pacote.quantidade - saldo.consumidas,
      profissionalContratadoId: pacote.profissionalId,
      servicoId: pacote.servicoId,
      iniciaEm: pacote.iniciaEm.toISOString().slice(0, 10),
      validadeAte: pacote.validadeAte?.toISOString().slice(0, 10) ?? null,
      snapshotId: snapshot?.id ?? null,
      snapshotConferido,
      regraComissaoVenda: snapshotConferido && preco ? preco.repasse : null,
      valorUnitarioCentavos: snapshotConferido && preco ? preco.valorCentavos : null,
      saldo,
      sequenciaRazao: ultima?.sequencia ?? 0,
      vinculosCompletos: completos,
      vinculos: completos ? vinculos : null,
    };
  }
  if (modalidade === "mensalidade" && mensal && item) {
    const contrato = await tx.contratoMensalidade.findFirst({
      where: { id: mensal.contratoId, clinicaId: ator.clinicaId },
    });
    if (
      !contrato ||
      contrato.pacienteId !== c.pacienteId ||
      contrato.valorMensalCentavos !== mensal.valorCentavos ||
      mensal.valorCentavos !== item.valorCentavos ||
      item.quantidade !== 1 ||
      item.snapshotPrecoId !== null
    )
      restricoes.push("contrato_incompativel");
    const vinculos = await tx.$queryRaw<
      Vinculo[]
    >`SELECT o."sessaoId" AS "referenciaId",o."sessaoId",o.tipo AS movimento,NULL::integer AS sequencia,
      o."versaoSessao" AS "versaoOrigem",s."profissionalId",s.status,s.versao AS "versaoSessao",
      (s.id IS NOT NULL AND s."pacienteId"=${contrato?.pacienteId ?? c.pacienteId}::uuid AND s."servicoId"=${contrato?.servicoId ?? null}::uuid AND s."profissionalId"=${contrato?.profissionalId ?? null}::uuid AND o."cobrancaId"=${c.id}::uuid AND versao_origem_mensal_conferida(${ator.clinicaId}::uuid,s.id,o."versaoSessao",s.versao,s.status)) IS TRUE AS "contextoConferido"
      FROM "OrigemFaturamentoSessao" o LEFT JOIN "Sessao" s ON s.id=o."sessaoId" AND s."clinicaId"=o."clinicaId"
      WHERE o."competenciaMensalidadeId"=${mensal.id}::uuid AND o."clinicaId"=${ator.clinicaId}::uuid AND o.tipo='mensalidade'
      ORDER BY o."sessaoId" LIMIT 1001`;
    const completos = vinculos.length <= 1000;
    if (!completos) restricoes.push("limite_vinculos");
    if (vinculos.some((v) => !v.contextoConferido)) restricoes.push("sessao_requer_conferencia");
    // Condições contratuais são independentes de recebimento e quantidade de sessões.
    // Nunca reinterpretar orçamento mensal como preço/comissão por unidade da venda.
    const declaracao = await tx.condicoesRepasseMensalidade.findFirst({
      where: { clinicaId: ator.clinicaId, cobrancaId: c.id },
      orderBy: { versao: "desc" },
    });
    let condicoesMensais: Extract<FonteRateio, { modalidade: "mensalidade" }>["condicoesMensais"] =
      null;
    let quantidade: number | null = null;
    if (declaracao) {
      const [{ fonteAtual, assinaturaAtual }] = await tx.$queryRaw<
        {
          fonteAtual: Prisma.JsonValue | null;
          assinaturaAtual: string | null;
        }[]
      >`SELECT f AS "fonteAtual",assinatura_fonte_condicoes_mensais(f) AS "assinaturaAtual"
        FROM (SELECT fonte_condicoes_repasse_mensal(${ator.clinicaId}::uuid,${c.id}::uuid) f) origem`;
      const parsed = condicoesMensaisSchema.safeParse(declaracao.snapshot);
      let conferida = false;
      if (
        fonteAtual &&
        parsed.success &&
        declaracao.politicaId === politica?.id &&
        declaracao.competenciaId === mensal.id &&
        declaracao.fonteConferida === assinaturaAtual
      ) {
        const [{ esperado, assinatura }] = await tx.$queryRaw<
          {
            esperado: Prisma.JsonValue;
            assinatura: string;
          }[]
        >`SELECT e AS esperado,assinatura_condicoes_repasse_mensal(${declaracao.politicaId}::uuid,e) assinatura
          FROM (SELECT montar_condicoes_repasse_mensal(${ator.clinicaId}::uuid,${c.id}::uuid,
            ${declaracao.quantidade}::integer,${JSON.stringify(declaracao.regra)}::jsonb,
            ${declaracao.versao}::integer,${declaracao.referenciaFonte}::text,
            ${declaracao.referenciaValidacao}::text) e) reconstruida`;
        conferida =
          isDeepStrictEqual(esperado, declaracao.snapshot) && assinatura === declaracao.assinatura;
      }
      if (conferida && parsed.success) {
        quantidade = parsed.data.quantidade;
        condicoesMensais = {
          id: declaracao.id,
          versao: declaracao.versao,
          politicaId: declaracao.politicaId,
          orcamento: parsed.data.orcamento,
        };
        if (vinculos.length > quantidade) restricoes.push("vinculos_excedem_unidades_mensais");
      } else restricoes.push("condicoes_mensais_desatualizadas");
    }
    if (!condicoesMensais)
      restricoes.push("comissao_mensal_nao_definida", "unidades_mensais_nao_definidas");
    fonte = {
      modalidade,
      competenciaId: mensal.id,
      contratoId: mensal.contratoId,
      competencia: mensal.competencia,
      iniciaEm: mensal.iniciaEm.toISOString().slice(0, 10),
      terminaEm: mensal.terminaEm.toISOString().slice(0, 10),
      profissionalContratadoId: contrato?.profissionalId ?? null,
      servicoId: contrato?.servicoId ?? null,
      quantidade,
      regraComissaoVenda: null,
      condicoesMensais,
      vinculosCompletos: completos,
      vinculos: completos ? vinculos : null,
    };
  }
  const dados = {
    clinicaId: ator.clinicaId,
    cobrancaId: c.id,
    itemCobrancaId: item?.id ?? null,
    modalidade,
    brutoCentavos: c.brutoCentavos,
    descontoCentavos: c.descontoCentavos,
    liquidoCentavos: c.liquidoCentavos,
    recebidoCentavos,
    cancelada,
    politica,
    fonte,
    restricoes,
  };
  const fonteHash = createHash("sha256").update(JSON.stringify(dados)).digest("hex");
  const composicao =
    modalidade === "pacote"
      ? await tx.composicaoRateioPacote.findFirst({
          where: { clinicaId: ator.clinicaId, cobrancaId: c.id },
          orderBy: { versao: "desc" },
          select: { fonteHash: true },
        })
      : modalidade === "mensalidade"
        ? await tx.composicaoRateioMensalidade.findFirst({
            where: { clinicaId: ator.clinicaId, cobrancaId: c.id },
            orderBy: { versao: "desc" },
            select: { fonteHash: true },
          })
        : null;
  let assinaturaComposicaoAtual = fonteHash;
  if (modalidade === "mensalidade" && composicao) {
    const [{ assinatura }] = await tx.$queryRaw<
      { assinatura: string | null }[]
    >`SELECT assinatura_fonte_composicao_mensal(${ator.clinicaId}::uuid,${c.id}::uuid) assinatura`;
    assinaturaComposicaoAtual = assinatura ?? "";
  }
  return {
    ...dados,
    fonteHash,
    composicaoAprovada: composicao?.fonteHash === assinaturaComposicaoAtual,
    integracaoOperacional: false as const,
  };
}
