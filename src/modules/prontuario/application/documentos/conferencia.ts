import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import type {
  PrismaClient,
  PreviaDocumento,
  Prisma,
} from "../../../../shared/database/generated/prisma/client";
import type { Solicitante } from "../../../../shared/auth/policies/servidor";
import { AcessoNegado } from "../../../../shared/auth/policies/erros";
import { registrarEvento } from "../../../../shared/audit/eventos";
import type { ChaveiroClinico } from "../../../../shared/crypto/campos";
import { cifrarPersistente, reservarEnvelope } from "../../../../shared/crypto/persistencia";
import { StorageIndisponivel, type StoragePrivado } from "../../../../shared/storage/s3";
import {
  documentoClinicoSchema,
  pedidoPreviaDocumentoSchema,
} from "../../domain/documentos/contratos";
import { carregarFonteDocumento } from "./fonte";
import { gerarPreviaDocumentoClinico } from "./pdf";
const criarSchema = pedidoPreviaDocumentoSchema.extend({ anteriorId: z.uuid().optional() });
const confirmarSchema = z.strictObject({
  id: z.uuid(),
  hashPdf: z.string().regex(/^[a-f0-9]{64}$/),
  conferi: z.literal(true),
});
const hash = (b: Buffer) => createHash("sha256").update(b).digest("hex");
const recurso = (r: PreviaDocumento) =>
  z.enum(["registroPsicologico", "fisioterapia"]).parse(r.recurso);
const contexto = (r: { clinicaId: string; recurso: string; id: string }, arquivo = false) => ({
  clinicaId: r.clinicaId,
  recurso: z.enum(["registroPsicologico", "fisioterapia"]).parse(r.recurso),
  registroId: r.id,
  campo: arquivo ? `arquivo:${r.id}` : "conteudoCifrado",
});
const chaveObjeto = (r: { clinicaId: string; id: string }) => `privado/${r.clinicaId}/${r.id}`;
const meta = (r: PreviaDocumento) => ({
  id: r.id,
  modelo: r.modelo,
  serieId: r.serieId,
  versao: r.versao,
  anteriorId: r.anteriorId,
  estado: r.estado,
  hashPdf: r.hashPdf,
  expiraEm: r.expiraEm.toISOString(),
  conferidaEm: r.conferidaEm?.toISOString() ?? null,
});
export class ConflitoConferencia extends Error {
  constructor() {
    super(
      "A prévia mudou, expirou ou ainda não foi baixada. Gere ou consulte a versão atual e confira novamente.",
    );
  }
}

/** Conferência técnica de prévias; nunca aprova modelo, emite documento ou cria assinatura. */
export function criarConferenciaDocumentos(
  banco: PrismaClient,
  obterChaves: () => ChaveiroClinico,
  obterStorage: () => Promise<StoragePrivado>,
  renderizar = gerarPreviaDocumentoClinico,
) {
  async function carregar(
    tx: Prisma.TransactionClient,
    ator: Solicitante,
    id: string,
    travar = false,
  ) {
    if (travar)
      await tx.$queryRaw`SELECT id FROM "PreviaDocumento" WHERE id=${id}::uuid AND "clinicaId"=${ator.clinicaId}::uuid AND "autorId"=${ator.id}::uuid FOR UPDATE`;
    const r = await tx.previaDocumento.findFirst({
      where: { id, clinicaId: ator.clinicaId, autorId: ator.id },
    });
    if (!r) throw new AcessoNegado();
    const fonte = await carregarFonteDocumento(tx, ator, recurso(r), r.registroId);
    return { r, ...fonte };
  }
  function vigente(r: PreviaDocumento) {
    if (r.estado === "preparando" || r.expiraEm.getTime() <= Date.now())
      throw new ConflitoConferencia();
  }
  function conferirCadastro(
    r: PreviaDocumento,
    dados: Awaited<ReturnType<typeof carregarFonteDocumento>>["dados"],
  ) {
    const d = documentoClinicoSchema.parse(
      JSON.parse(obterChaves().abrir(r.snapshotCifrado, contexto(r))),
    );
    if (Object.entries(dados).some(([k, v]) => d[k as keyof typeof d] !== v))
      throw new ConflitoConferencia();
    return d;
  }
  return {
    async criar(ator: Solicitante, entrada: unknown) {
      const d = criarSchema.parse(entrada),
        id = randomUUID();
      const inicial = await banco.$transaction(async (tx) => {
        const f = await carregarFonteDocumento(tx, ator, d.recurso, d.registroId);
        if (d.anteriorId) {
          const p = (await carregar(tx, ator, d.anteriorId)).r;
          if (p.recurso !== d.recurso || p.registroId !== d.registroId || p.modelo !== d.modelo)
            throw new AcessoNegado();
        }
        return f;
      });
      const agora = new Date(),
        documento = documentoClinicoSchema.parse({
          formato: 1,
          id,
          modelo: d.modelo,
          versaoModelo: 1,
          categoria: d.recurso === "fisioterapia" ? "fisioterapia" : "psicologia",
          ...inicial.dados,
          emitidoEm: agora.toISOString(),
          finalidade: d.finalidade,
          destinatario: d.destinatario,
          texto: d.texto,
        });
      const pdf = Buffer.from(await renderizar(documento));
      const chaves = obterChaves();
      const criado = await banco.$transaction(async (tx) => {
        const f = await carregarFonteDocumento(tx, ator, d.recurso, d.registroId);
        if (JSON.stringify(f.dados) !== JSON.stringify(inicial.dados))
          throw new ConflitoConferencia();
        let serieId: string = id,
          versao = 1;
        if (d.anteriorId) {
          const pai = (await carregar(tx, ator, d.anteriorId, true)).r;
          if (
            pai.recurso !== d.recurso ||
            pai.registroId !== d.registroId ||
            pai.modelo !== d.modelo
          )
            throw new AcessoNegado();
          if (await tx.previaDocumento.findUnique({ where: { anteriorId: pai.id } }))
            throw new ConflitoConferencia();
          serieId = pai.serieId;
          versao = pai.versao + 1;
        }
        const ctx = { clinicaId: ator.clinicaId, recurso: d.recurso, id };
        const snapshot = await cifrarPersistente(
          tx,
          chaves,
          JSON.stringify(documento),
          contexto(ctx),
        );
        const envelope = await reservarEnvelope(
          tx,
          chaves,
          chaves.cifrarArquivo(pdf, contexto(ctx, true)),
        );
        const objeto = Buffer.from(JSON.stringify(envelope));
        const r = await tx.previaDocumento.create({
          data: {
            id,
            clinicaId: ator.clinicaId,
            autorId: ator.id,
            recurso: d.recurso,
            registroId: d.registroId,
            modelo: d.modelo,
            serieId,
            versao,
            anteriorId: d.anteriorId,
            snapshotCifrado: snapshot,
            hashPdf: hash(pdf),
            hashObjeto: hash(objeto),
            estado: "preparando",
            criadoEm: agora,
            expiraEm: new Date(agora.getTime() + 15 * 60000),
          },
        });
        await registrarEvento(tx, f.escopo, d.registroId, id);
        return { r, objeto };
      });
      // Um UUID de objeto novo por versão. Falha deixa preparando e nunca baixável.
      await (await obterStorage()).gravar(chaveObjeto(criado.r), criado.objeto);
      return banco.$transaction(async (tx) => {
        const atual = await carregar(tx, ator, id, true);
        conferirCadastro(atual.r, atual.dados);
        const r = await tx.previaDocumento.update({ where: { id }, data: { estado: "pronta" } });
        await registrarEvento(tx, atual.escopo, r.registroId, id);
        return meta(r);
      });
    },
    async identificar(ator: Solicitante, entrada: unknown) {
      const d = z
        .strictObject({
          recurso: z.enum(["registroPsicologico", "fisioterapia"]),
          registroId: z.uuid(),
        })
        .parse(entrada);
      return banco.$transaction(async (tx) => {
        const f = await carregarFonteDocumento(tx, ator, d.recurso, d.registroId);
        await registrarEvento(tx, f.escopo, d.registroId, randomUUID());
        return f.dados;
      });
    },
    async listar(ator: Solicitante, entrada: unknown) {
      const d = z
        .strictObject({
          recurso: z.enum(["registroPsicologico", "fisioterapia"]),
          registroId: z.uuid(),
          depois: z.uuid().optional(),
        })
        .parse(entrada);
      return banco.$transaction(async (tx) => {
        const fonte = await carregarFonteDocumento(tx, ator, d.recurso, d.registroId);
        const where = {
          clinicaId: ator.clinicaId,
          autorId: ator.id,
          recurso: d.recurso,
          registroId: d.registroId,
        };
        const cursor = d.depois
          ? await tx.previaDocumento.findFirst({ where: { ...where, id: d.depois } })
          : null;
        if (d.depois && !cursor) throw new AcessoNegado();
        const linhas = await tx.previaDocumento.findMany({
          where: {
            ...where,
            ...(cursor
              ? {
                  OR: [
                    { criadoEm: { lt: cursor.criadoEm } },
                    { criadoEm: cursor.criadoEm, id: { lt: cursor.id } },
                  ],
                }
              : {}),
          },
          orderBy: [{ criadoEm: "desc" }, { id: "desc" }],
          take: 21,
        });
        const itens = linhas.slice(0, 20);
        for (const r of itens) await registrarEvento(tx, fonte.escopo, r.registroId, r.id);
        return { itens: itens.map(meta), proximo: linhas.length > 20 ? itens.at(-1)!.id : null };
      });
    },
    async ler(ator: Solicitante, id: string) {
      z.uuid().parse(id);
      return banco.$transaction(async (tx) => {
        const atual = await carregar(tx, ator, id);
        if (atual.r.estado === "preparando") throw new ConflitoConferencia();
        const documento = documentoClinicoSchema.parse(
          JSON.parse(obterChaves().abrir(atual.r.snapshotCifrado, contexto(atual.r))),
        );
        await registrarEvento(tx, atual.escopo, atual.r.registroId, atual.r.id);
        return { previa: meta(atual.r), documento };
      });
    },
    async consultar(ator: Solicitante, id: string) {
      z.uuid().parse(id);
      return banco.$transaction(async (tx) => {
        const atual = await carregar(tx, ator, id);
        await registrarEvento(tx, atual.escopo, atual.r.registroId, atual.r.id);
        return meta(atual.r);
      });
    },
    async baixar(ator: Solicitante, id: string) {
      z.uuid().parse(id);
      const inicial = await banco.$transaction(async (tx) => {
        const f = await carregar(tx, ator, id);
        vigente(f.r);
        conferirCadastro(f.r, f.dados);
        return f;
      });
      const objeto = await (await obterStorage()).ler(chaveObjeto(inicial.r));
      if (hash(objeto) !== inicial.r.hashObjeto) throw new StorageIndisponivel();
      let pdf: Buffer;
      try {
        pdf = obterChaves().abrirArquivo(
          JSON.parse(objeto.toString("utf8")),
          contexto(inicial.r, true),
        );
      } catch {
        throw new StorageIndisponivel();
      }
      if (hash(pdf) !== inicial.r.hashPdf) throw new StorageIndisponivel();
      await banco.$transaction(async (tx) => {
        const atual = await carregar(tx, ator, id, true);
        vigente(atual.r);
        conferirCadastro(atual.r, atual.dados);
        if (!atual.r.baixadaEm)
          await tx.previaDocumento.update({ where: { id }, data: { baixadaEm: new Date() } });
        await registrarEvento(tx, atual.escopo, atual.r.registroId, id);
      });
      return pdf;
    },
    async confirmar(ator: Solicitante, entrada: unknown) {
      const d = confirmarSchema.parse(entrada);
      return banco.$transaction(async (tx) => {
        const atual = await carregar(tx, ator, d.id, true),
          r = atual.r;
        vigente(r);
        conferirCadastro(r, atual.dados);
        if (
          !r.baixadaEm ||
          r.hashPdf !== d.hashPdf ||
          (await tx.previaDocumento.findUnique({ where: { anteriorId: r.id } }))
        )
          throw new ConflitoConferencia();
        const resultado =
          r.estado === "conferida"
            ? r
            : await tx.previaDocumento.update({
                where: { id: r.id },
                data: { estado: "conferida", conferidaEm: new Date() },
              });
        await registrarEvento(tx, atual.escopo, r.registroId, r.id);
        return meta(resultado);
      });
    },
  };
}

export type MetadadosPrevia = ReturnType<typeof meta>;
