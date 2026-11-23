import {
  consultarReversoesDocumento,
  anexarDemonstrativoReversoes,
} from "../../infrastructure/estornos-compartilhados/recibos-reversoes";
import { createHash } from "node:crypto";
import { podeAcessarRecibos } from "../../domain/recibos/acesso";
import {
  relatarLiberacaoModeloRecibo,
  exigirModeloReciboSuportado,
} from "../../domain/recibos/liberacao";
import type { Prisma, PrismaClient } from "../../../../shared/database/generated/prisma/client";
import {
  autorizar,
  carregarSujeito,
  type Solicitante,
} from "../../../../shared/auth/policies/servidor";
import { AcessoNegado } from "../../../../shared/auth/policies/erros";
import { travarRazao } from "../recebiveis";
import { AuditoriaFinanceiraIndisponivel } from "../precos";
import { originalReciboSchema, projetarModeloRecibo } from "../../domain/recibos/modelo";
import {
  consultarDocumentoReciboSchema,
  conferirDocumentoReciboSchema,
  declararDocumentoReciboSchema,
  montarOriginalDocumentoRecibo,
  ConflitoDocumentoRecibo,
  type FonteDocumentoRecibo,
  type ConferenciaDocumentoRecibo,
} from "../../domain/recibos/documentos";
import { gerarPdfRecibo } from "./pdf";

type Tx = Prisma.TransactionClient;
type Documento = {
  id: string;
  reciboId: string;
  pagamentoId: string;
  original: Prisma.JsonValue;
  pedidoHash: string;
  pdfOriginal: Uint8Array;
  pdfHash: string;
  originalHash: string;
  criadoEm: Date;
};
async function acesso(tx: Tx, ator: Solicitante, escrita = false) {
  await autorizar(tx, ator, "financeiro", escrita ? "alterar" : "ler");
  const sujeito = await carregarSujeito(tx, ator);
  if (!podeAcessarRecibos(sujeito.perfis, escrita ? "declarar" : "ler")) throw new AcessoNegado();
  return podeAcessarRecibos(sujeito.perfis, "declarar");
}
async function preparar(tx: Tx, ator: Solicitante, escrita = false) {
  await acesso(tx, ator, escrita);
  await travarRazao(tx, ator.clinicaId);
  return acesso(tx, ator, escrita);
}
async function origem(tx: Tx, ator: Solicitante, reciboId: string) {
  const r = await tx.reciboPagamento.findFirst({
    where: { id: reciboId, clinicaId: ator.clinicaId },
    select: { id: true, pagamentoId: true, numero: true },
  });
  if (!r) throw new AcessoNegado();
  return r;
}
async function fonte(tx: Tx, ator: Solicitante, reciboId: string) {
  const [r] = await tx.$queryRaw<
    { fonte: FonteDocumentoRecibo | null; assinatura: string | null }[]
  >`
    SELECT fonte_documento_recibo(${ator.clinicaId}::uuid,${reciboId}::uuid) fonte,
    assinatura_fonte_documento_recibo(${ator.clinicaId}::uuid,${reciboId}::uuid) assinatura`;
  if (!r?.fonte || !r.assinatura) throw new ConflitoDocumentoRecibo("FONTE");
  return { fonte: r.fonte, fonteConferida: r.assinatura };
}
async function documento(tx: Tx, ator: Solicitante, reciboId: string) {
  const linhas = await tx.$queryRaw<
    Documento[]
  >`SELECT id,"reciboId","pagamentoId",original,"pedidoHash","pdfOriginal","pdfHash","originalHash","criadoEm"
    FROM "DocumentoRecibo" WHERE "clinicaId"=${ator.clinicaId}::uuid AND "reciboId"=${reciboId}::uuid`;
  return linhas[0] ?? null;
}
async function estorno(tx: Tx, ator: Solicitante, pagamentoId: string) {
  const e = await tx.estornoPagamento.findFirst({
    where: { pagamentoId, clinicaId: ator.clinicaId },
    select: { id: true, clinicaId: true, pagamentoId: true, criadoEm: true },
  });
  return e ? { ...e, criadoEm: e.criadoEm.toISOString() } : null;
}
function resumo(d: Documento, reutilizado: boolean) {
  const original = originalReciboSchema.parse(d.original);
  return {
    documentoId: d.id,
    referencia: original.origem.referencia,
    reutilizado,
    emissaoAutorizada: false as const,
    coberturaFiscal: false as const,
  };
}
export function criarGestaoDocumentosRecibos(banco: PrismaClient) {
  return {
    conferir: (ator: Solicitante, entrada: unknown): Promise<ConferenciaDocumentoRecibo> =>
      banco.$transaction(
        async (tx) => {
          const podeDeclarar = await preparar(tx, ator);
          const consulta = conferirDocumentoReciboSchema.parse(entrada);
          const reciboId =
            "reciboId" in consulta
              ? consulta.reciboId
              : (
                  await tx.reciboPagamento.findFirst({
                    where: {
                      clinicaId: ator.clinicaId,
                      numero: BigInt(consulta.referencia.slice(4)),
                    },
                    select: { id: true },
                  })
                )?.id;
          if (!reciboId) throw new AcessoNegado();
          const r = await origem(tx, ator, reciboId);
          const f = await fonte(tx, ator, reciboId);
          const d = await documento(tx, ator, reciboId);
          const e = await estorno(tx, ator, r.pagamentoId);
          const reversoes = await consultarReversoesDocumento(tx, ator, r.pagamentoId);
          await acesso(tx, ator);
          return {
            ...f,
            liberacao: relatarLiberacaoModeloRecibo(d ? { original: d.original } : {}),
            reversoes,
            podeDeclarar: podeDeclarar && !d && !e && !reversoes.length,
            estorno: e,
            documento: d
              ? {
                  id: d.id,
                  criadoEm: d.criadoEm.toISOString(),
                  original: originalReciboSchema.parse(d.original),
                }
              : null,
            emissaoAutorizada: false,
            coberturaFiscal: false,
          };
        },
        { timeout: 20000 },
      ),
    declarar: (ator: Solicitante, entrada: unknown) =>
      banco.$transaction(
        async (tx) => {
          await preparar(tx, ator, true);
          const d = declararDocumentoReciboSchema.parse(entrada);
          const [{ pedidoHash }] = await tx.$queryRaw<{ pedidoHash: string }[]>`
        SELECT encode(sha256(convert_to(${JSON.stringify(d)}::jsonb::text,'UTF8')),'hex') AS "pedidoHash"`;
          const [replay] = await tx.$queryRaw<
            Documento[]
          >`SELECT id,"reciboId","pagamentoId",original,"pedidoHash","pdfOriginal","pdfHash","originalHash","criadoEm"
        FROM "DocumentoRecibo" WHERE "clinicaId"=${ator.clinicaId}::uuid AND "autorId"=${ator.id}::uuid AND "chavePedido"=${d.chavePedido}::uuid`;
          if (replay) {
            if (replay.pedidoHash !== pedidoHash)
              throw new ConflitoDocumentoRecibo("PEDIDO_DIVERGENTE");
            return resumo(replay, true);
          }
          const r = await origem(tx, ator, d.reciboId);
          if (await documento(tx, ator, d.reciboId))
            throw new ConflitoDocumentoRecibo("JA_DECLARADO");
          if (await estorno(tx, ator, r.pagamentoId))
            throw new ConflitoDocumentoRecibo("ESTORNADO");
          if ((await consultarReversoesDocumento(tx, ator, r.pagamentoId)).length)
            throw new ConflitoDocumentoRecibo("ESTORNADO");
          const f = await fonte(tx, ator, d.reciboId);
          if (f.fonteConferida !== d.fonteConferida) throw new ConflitoDocumentoRecibo("FONTE");
          const original = montarOriginalDocumentoRecibo(f.fonte, d);
          const bytes = await gerarPdfRecibo({
            original,
            origemConferida: f.fonte.origem,
            estorno: null,
          });
          await acesso(tx, ator, true);
          const [p] = await tx.$queryRaw<
            Documento[]
          >`INSERT INTO "DocumentoRecibo"("clinicaId","reciboId","pagamentoId","autorId","chavePedido","pedidoHash","fonteHash",declaracao,original,"originalHash","pdfOriginal","pdfHash")
        VALUES(${ator.clinicaId}::uuid,${d.reciboId}::uuid,${r.pagamentoId}::uuid,${ator.id}::uuid,${d.chavePedido}::uuid,${pedidoHash},${f.fonteConferida},${JSON.stringify(d)}::jsonb,${JSON.stringify(original)}::jsonb,
        encode(sha256(convert_to(${JSON.stringify(original)}::jsonb::text,'UTF8')),'hex'),${Buffer.from(bytes)},${createHash("sha256").update(bytes).digest("hex")})
        RETURNING id,"reciboId","pagamentoId",original,"pedidoHash","pdfOriginal","pdfHash","originalHash","criadoEm"`;
          try {
            await tx.eventoFinanceiro.create({
              data: {
                clinicaId: ator.clinicaId,
                atorId: ator.id,
                recurso: "documento_recibo",
                registroId: p.id,
                acao: "criar",
                correlacaoId: d.chavePedido,
              },
            });
          } catch {
            throw new AuditoriaFinanceiraIndisponivel();
          }
          return resumo(p, false);
        },
        { timeout: 20000 },
      ),
    baixar: (ator: Solicitante, entrada: unknown) =>
      banco.$transaction(
        async (tx) => {
          await preparar(tx, ator);
          const { reciboId } = consultarDocumentoReciboSchema.parse(entrada);
          const r = await origem(tx, ator, reciboId);
          const d = await documento(tx, ator, reciboId);
          if (!d) throw new ConflitoDocumentoRecibo("SEM_DOCUMENTO");
          const [{ integra }] = await tx.$queryRaw<
            { integra: boolean }[]
          >`SELECT "originalHash"=encode(sha256(convert_to(original::text,'UTF8')),'hex')
        AND "pdfHash"=encode(sha256("pdfOriginal"),'hex') AS integra FROM "DocumentoRecibo" WHERE id=${d.id}::uuid AND "clinicaId"=${ator.clinicaId}::uuid`;
          if (!integra) throw new ConflitoDocumentoRecibo("INTEGRIDADE");
          const e = await estorno(tx, ator, r.pagamentoId);
          const original = originalReciboSchema.parse(d.original);
          exigirModeloReciboSuportado(original);
          const reversoes = await consultarReversoesDocumento(tx, ator, r.pagamentoId);
          const origemConferida = {
            clinicaId: ator.clinicaId,
            reciboId: r.id,
            pagamentoId: r.pagamentoId,
            referencia: `REC-${String(r.numero).padStart(8, "0")}`,
          };
          const modelo = projetarModeloRecibo({ original, origemConferida, estorno: e });
          const bytes = e
            ? await gerarPdfRecibo({ original, origemConferida, estorno: e })
            : new Uint8Array(d.pdfOriginal);
          await acesso(tx, ator);
          return {
            bytes: await anexarDemonstrativoReversoes(bytes, reversoes),
            reversoes,
            referencia: original.origem.referencia,
            situacao: reversoes.length ? ("com_reversoes_por_alocacao" as const) : modelo.situacao,
            emissaoAutorizada: false as const,
            coberturaFiscal: false as const,
          };
        },
        { timeout: 20000 },
      ),
  };
}
