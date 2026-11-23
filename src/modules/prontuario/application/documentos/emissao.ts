import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import type {
  PrismaClient,
  Prisma,
  DocumentoEmitido,
} from "../../../../shared/database/generated/prisma/client";
import type { Solicitante } from "../../../../shared/auth/policies/servidor";
import { AcessoNegado } from "../../../../shared/auth/policies/erros";
import { registrarEvento } from "../../../../shared/audit/eventos";
import type { ChaveiroClinico } from "../../../../shared/crypto/campos";
import { cifrarPersistente, reservarEnvelope } from "../../../../shared/crypto/persistencia";
import { StorageIndisponivel, type StoragePrivado } from "../../../../shared/storage/s3";
import { definirModeloDocumento } from "../../domain/documentos/modelos";
import { documentoClinicoSchema } from "../../domain/documentos/contratos";
import { carregarFonteDocumento } from "./fonte";
import { gerarDocumentoClinicoEmitido } from "./pdf";
import { ConflitoConferencia } from "./conferencia";
const hash = (b: Buffer) => createHash("sha256").update(b).digest("hex");
const recurso = (r: { recurso: string }) =>
  z.enum(["registroPsicologico", "fisioterapia"]).parse(r.recurso);
const ctx = (r: { clinicaId: string; id: string; recurso: string }, arquivo = false) => ({
  clinicaId: r.clinicaId,
  recurso: recurso(r),
  registroId: r.id,
  campo: arquivo ? `arquivo:${r.id}` : "conteudoCifrado",
});
const meta = (r: DocumentoEmitido) => ({
  id: r.id,
  previaId: r.previaId,
  estado: r.estado,
  hashPdf: r.hashPdf,
  criadoEm: r.criadoEm.toISOString(),
  emitidoEm: r.emitidoEm?.toISOString() ?? null,
});
export class ModeloNaoValidado extends Error {
  constructor() {
    super("Valide o modelo desta categoria antes de emitir o documento.");
  }
}
export function criarEmissaoDocumentos(
  banco: PrismaClient,
  obterChaves: () => ChaveiroClinico,
  obterStorage: () => Promise<StoragePrivado>,
) {
  async function previa(
    tx: Prisma.TransactionClient,
    ator: Solicitante,
    id: string,
    travar = false,
    arquivado = false,
  ) {
    if (travar)
      await tx.$queryRaw`SELECT id FROM "PreviaDocumento" WHERE id=${id}::uuid AND "clinicaId"=${ator.clinicaId}::uuid AND "autorId"=${ator.id}::uuid FOR UPDATE`;
    const r = await tx.previaDocumento.findFirst({
      where: { id, clinicaId: ator.clinicaId, autorId: ator.id },
    });
    if (!r) throw new AcessoNegado();
    return { r, ...(await carregarFonteDocumento(tx, ator, recurso(r), r.registroId, arquivado)) };
  }
  async function modelo(tx: Prisma.TransactionClient, f: Awaited<ReturnType<typeof previa>>) {
    const d = definirModeloDocumento(f.r.recurso, f.r.modelo);
    const validacao = await tx.modeloDocumentoValidado.findFirst({
      where: {
        clinicaId: f.r.clinicaId,
        autorId: f.r.autorId,
        recurso: f.r.recurso,
        modelo: f.r.modelo,
        versaoModelo: d.versao,
        hashModelo: d.hashModelo,
        registroConselho: f.dados.registroConselho,
      },
    });
    return { definicao: d, validacao };
  }
  async function pronta(tx: Prisma.TransactionClient, f: Awaited<ReturnType<typeof previa>>) {
    const r = f.r;
    if (
      r.estado !== "conferida" ||
      r.expiraEm.getTime() <= Date.now() ||
      (await tx.previaDocumento.findUnique({ where: { anteriorId: r.id } }))
    )
      throw new ConflitoConferencia();
    const d = documentoClinicoSchema.parse(
      JSON.parse(obterChaves().abrir(r.snapshotCifrado, ctx(r))),
    );
    if (
      d.id !== r.id ||
      d.modelo !== r.modelo ||
      Object.entries(f.dados).some(([k, v]) => d[k as keyof typeof d] !== v)
    )
      throw new ConflitoConferencia();
    const m = await modelo(tx, f);
    if (!m.validacao) throw new ModeloNaoValidado();
    return { documento: d, validacao: m.validacao };
  }
  return {
    async consultarModelo(ator: Solicitante, id: string) {
      z.uuid().parse(id);
      return banco.$transaction(async (tx) => {
        const f = await previa(tx, ator, id),
          m = await modelo(tx, f);
        await registrarEvento(tx, f.escopo, f.r.registroId, id);
        return { ...m.definicao, validado: !!m.validacao };
      });
    },
    async validarModelo(ator: Solicitante, entrada: unknown) {
      const d = z
        .strictObject({
          previaId: z.uuid(),
          hashModelo: z.string().regex(/^[a-f0-9]{64}$/),
          conferi: z.literal(true),
        })
        .parse(entrada);
      return banco.$transaction(async (tx) => {
        const f = await previa(tx, ator, d.previaId),
          def = definirModeloDocumento(f.r.recurso, f.r.modelo);
        if (def.hashModelo !== d.hashModelo) throw new ModeloNaoValidado();
        const chave = [
          ator.id,
          f.r.recurso,
          f.r.modelo,
          def.hashModelo,
          f.dados.registroConselho,
        ].join(":");
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${chave},0))`;
        const atual = await previa(tx, ator, d.previaId);
        if (JSON.stringify(atual.dados) !== JSON.stringify(f.dados))
          throw new ConflitoConferencia();
        let m = (await modelo(tx, f)).validacao;
        if (!m)
          m = await tx.modeloDocumentoValidado.create({
            data: {
              clinicaId: ator.clinicaId,
              autorId: ator.id,
              recurso: f.r.recurso,
              modelo: f.r.modelo,
              versaoModelo: def.versao,
              hashModelo: def.hashModelo,
              registroConselho: f.dados.registroConselho,
            },
          });
        await registrarEvento(tx, f.escopo, f.r.registroId, m.id);
        return { ...def, validado: true };
      });
    },
    async emitir(ator: Solicitante, entrada: unknown) {
      const d = z
        .strictObject({
          previaId: z.uuid(),
          hashPdf: z.string().regex(/^[a-f0-9]{64}$/),
          confirmoEmissao: z.literal(true),
        })
        .parse(entrada);
      const r = await banco.$transaction(async (tx) => {
        const f = await previa(tx, ator, d.previaId, true);
        if (f.r.hashPdf !== d.hashPdf) throw new ConflitoConferencia();
        const existente = await tx.documentoEmitido.findUnique({ where: { previaId: f.r.id } });
        if (existente?.estado === "emitido") {
          await registrarEvento(tx, f.escopo, f.r.registroId, existente.id);
          return existente;
        }
        const p = await pronta(tx, f);
        if (existente) {
          if (existente.validacaoModeloId !== p.validacao.id) throw new ModeloNaoValidado();
          return existente;
        }
        const id = randomUUID(),
          agora = new Date(),
          chaves = obterChaves(),
          c = { clinicaId: ator.clinicaId, recurso: f.r.recurso, id };
        const pdf = Buffer.from(
          await gerarDocumentoClinicoEmitido(p.documento, {
            id,
            geradoEm: agora.toISOString(),
            versao: f.r.versao,
          }),
        );
        const snapshot = await cifrarPersistente(tx, chaves, JSON.stringify(p.documento), ctx(c));
        const objeto = JSON.stringify(
          await reservarEnvelope(tx, chaves, chaves.cifrarArquivo(pdf, ctx(c, true))),
        );
        const doc = await tx.documentoEmitido.create({
          data: {
            id,
            previaId: f.r.id,
            validacaoModeloId: p.validacao.id,
            clinicaId: ator.clinicaId,
            autorId: ator.id,
            recurso: f.r.recurso,
            registroId: f.r.registroId,
            snapshotCifrado: snapshot,
            objetoCifrado: objeto,
            hashPdf: hash(pdf),
            hashObjeto: hash(Buffer.from(objeto)),
            estado: "preparando",
            criadoEm: agora,
          },
        });
        await registrarEvento(tx, f.escopo, f.r.registroId, id);
        return doc;
      });
      if (r.estado === "emitido") return meta(r);
      await (
        await obterStorage()
      ).gravar(`privado/${r.clinicaId}/${r.id}`, Buffer.from(r.objetoCifrado));
      return banco.$transaction(async (tx) => {
        const f = await previa(tx, ator, d.previaId, true);
        const validada = await pronta(tx, f);
        const atual = await tx.documentoEmitido.findUniqueOrThrow({ where: { id: r.id } });
        if (atual.validacaoModeloId !== validada.validacao.id) throw new ModeloNaoValidado();
        const doc =
          atual.estado === "emitido"
            ? atual
            : await tx.documentoEmitido.update({
                where: { id: r.id },
                data: { estado: "emitido", emitidoEm: new Date() },
              });
        await registrarEvento(tx, f.escopo, f.r.registroId, doc.id);
        return meta(doc);
      });
    },
    async consultar(ator: Solicitante, id: string) {
      z.uuid().parse(id);
      return banco.$transaction(async (tx) => {
        const f = await previa(tx, ator, id, false, true),
          r = await tx.documentoEmitido.findUnique({ where: { previaId: id } });
        await registrarEvento(tx, f.escopo, f.r.registroId, r?.id ?? id);
        return r ? meta(r) : null;
      });
    },
    async baixar(ator: Solicitante, id: string) {
      z.uuid().parse(id);
      async function carregar(tx: Prisma.TransactionClient) {
        const r = await tx.documentoEmitido.findFirst({
          where: { id, clinicaId: ator.clinicaId, autorId: ator.id, estado: "emitido" },
        });
        if (!r) throw new AcessoNegado();
        const f = await previa(tx, ator, r.previaId, false, true);
        return { r, f };
      }
      const inicial = await banco.$transaction(carregar),
        r = inicial.r;
      const objeto = await (await obterStorage()).ler(`privado/${r.clinicaId}/${r.id}`);
      if (hash(objeto) !== r.hashObjeto) throw new StorageIndisponivel();
      let pdf: Buffer;
      try {
        pdf = obterChaves().abrirArquivo(JSON.parse(objeto.toString("utf8")), ctx(r, true));
      } catch {
        throw new StorageIndisponivel();
      }
      if (hash(pdf) !== r.hashPdf) throw new StorageIndisponivel();
      await banco.$transaction(async (tx) => {
        const atual = await carregar(tx);
        await registrarEvento(tx, atual.f.escopo, r.registroId, r.id);
      });
      return pdf;
    },
  };
}
export type MetadadosDocumentoEmitido = ReturnType<typeof meta>;
export type ModeloDocumentoDisponivel = Awaited<
  ReturnType<ReturnType<typeof criarEmissaoDocumentos>["consultarModelo"]>
>;
