import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import { Prisma, type PrismaClient } from "../database/generated/prisma/client";
import { autorizar, type Solicitante } from "../auth/policies/servidor";
import { predicadoSql } from "../auth/policies/sql";
import { AcessoNegado } from "../auth/policies/erros";
import { negarAcessoClinico } from "../audit/eventos";
import type { ChaveiroClinico, ContextoClinico } from "../crypto/campos";
import { reservarEnvelope } from "../crypto/persistencia";
import { registrarEvento } from "../audit/eventos";
import { lerLimitado, validarArquivo, limiteUpload, type MimeAnexo } from "./validacao";
import { StorageIndisponivel, type StoragePrivado } from "./s3";

export type PedidoAnexo = {
  ator: Solicitante;
  recurso: ContextoClinico["recurso"];
  registroId: string;
  correlacaoId: string;
};
export const chaveObjeto = (clinicaId: string, anexoId: string) =>
  `privado/${clinicaId}/${anexoId}`;
export const hashObjeto = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
export function contextoAnexo(
  clinicaId: string,
  recurso: ContextoClinico["recurso"],
  registroId: string,
  anexoId: string,
): ContextoClinico {
  return { clinicaId, recurso, registroId, campo: `arquivo:${anexoId}` };
}
const tabelas = {
  notaPrivada: "NotaPrivada",
  registroPsicologico: "RegistroPsicologico",
  fisioterapia: "RegistroFisioterapia",
} as const;
async function exigirPai(
  tx: Prisma.TransactionClient,
  pedido: PedidoAnexo,
  acao: "ler" | "alterar",
) {
  z.uuid().parse(pedido.registroId);
  z.uuid().parse(pedido.correlacaoId);
  const escopo = await autorizar(tx, pedido.ator, pedido.recurso, acao);
  if (!Object.hasOwn(tabelas, pedido.recurso)) throw new AcessoNegado();
  const linhas = await tx.$queryRaw<{ id: string }[]>(
    Prisma.sql`SELECT r.id FROM ${Prisma.raw('"' + tabelas[pedido.recurso] + '"')} r WHERE r.id = ${pedido.registroId}::uuid AND ${predicadoSql(escopo, pedido.recurso, acao)}`,
  );
  if (!linhas[0]) {
    if (["notaPrivada", "registroPsicologico", "fisioterapia"].includes(pedido.recurso))
      await negarAcessoClinico({
        clinicaId: pedido.ator.clinicaId,
        atorId: pedido.ator.id,
        recurso: pedido.recurso as "notaPrivada" | "registroPsicologico" | "fisioterapia",
        acaoTentada: acao,
        registroId: pedido.registroId,
      });
    throw new AcessoNegado();
  }
  return escopo;
}
export function criarServicoAnexos(
  banco: PrismaClient,
  storage: StoragePrivado,
  chaves: ChaveiroClinico,
  limite = limiteUpload(undefined),
) {
  limiteUpload(String(limite));
  return {
    async receber(pedido: PedidoAnexo, origem: AsyncIterable<Uint8Array>, mimeDeclarado: string) {
      // Negar acesso antes de consumir o stream ou chamar decoders externos.
      await banco.$transaction((tx) => exigirPai(tx, pedido, "alterar"));
      const bytes = await lerLimitado(origem, limite);
      const mime = await validarArquivo(bytes, mimeDeclarado);
      const id = randomUUID();
      const objeto = await banco.$transaction(async (tx) => {
        await exigirPai(tx, pedido, "alterar");
        const envelope = await reservarEnvelope(
          tx,
          chaves,
          chaves.cifrarArquivo(
            bytes,
            contextoAnexo(pedido.ator.clinicaId, pedido.recurso, pedido.registroId, id),
          ),
        );
        const dados = Buffer.from(JSON.stringify(envelope));
        await tx.anexoPrivado.create({
          data: {
            id,
            clinicaId: pedido.ator.clinicaId,
            recurso: pedido.recurso,
            registroId: pedido.registroId,
            autorId: pedido.ator.id,
            mime,
            tamanho: bytes.length,
            hashObjeto: hashObjeto(dados),
          },
        });
        return dados;
      });
      // Sem transação aberta durante I/O. Falhas deixam recebendo, nunca baixável.
      await storage.gravar(chaveObjeto(pedido.ator.clinicaId, id), objeto);
      await banco.$transaction(async (tx) => {
        const escopo = await exigirPai(tx, pedido, "alterar");
        const atualizados = await tx.anexoPrivado.updateMany({
          where: { id, estado: "recebendo" },
          data: { estado: "quarentena", atualizadoEm: new Date() },
        });
        if (atualizados.count !== 1) throw new StorageIndisponivel();
        await registrarEvento(tx, escopo, pedido.registroId, pedido.correlacaoId, id);
      });
      return { id, estado: "quarentena" as const, mime, tamanho: bytes.length };
    },
    async baixar(pedido: PedidoAnexo, id: string) {
      z.uuid().parse(id);
      const where = {
        id,
        clinicaId: pedido.ator.clinicaId,
        recurso: pedido.recurso,
        registroId: pedido.registroId,
        estado: "disponivel",
      };
      const anexo = await banco.$transaction(async (tx) => {
        await exigirPai(tx, pedido, "ler");
        return tx.anexoPrivado.findFirst({ where });
      });
      if (!anexo) {
        if (["notaPrivada", "registroPsicologico", "fisioterapia"].includes(pedido.recurso))
          await negarAcessoClinico({
            clinicaId: pedido.ator.clinicaId,
            atorId: pedido.ator.id,
            recurso: pedido.recurso as "notaPrivada" | "registroPsicologico" | "fisioterapia",
            acaoTentada: "ler",
            registroId: pedido.registroId,
            anexoId: id,
          });
        throw new AcessoNegado();
      }
      const objeto = await storage.ler(chaveObjeto(anexo.clinicaId, id));
      if (hashObjeto(objeto) !== anexo.hashObjeto) throw new StorageIndisponivel();
      let bytes: Buffer;
      try {
        bytes = chaves.abrirArquivo(
          JSON.parse(objeto.toString("utf8")),
          contextoAnexo(anexo.clinicaId, pedido.recurso, pedido.registroId, id),
        );
      } catch {
        throw new StorageIndisponivel();
      }
      if (bytes.length !== anexo.tamanho) throw new StorageIndisponivel();
      await banco.$transaction(async (tx) => {
        const escopo = await exigirPai(tx, pedido, "ler");
        if (
          !(await tx.anexoPrivado.findFirst({ where: { ...where, hashObjeto: anexo.hashObjeto } }))
        ) {
          if (["notaPrivada", "registroPsicologico", "fisioterapia"].includes(pedido.recurso))
            await negarAcessoClinico({
              clinicaId: pedido.ator.clinicaId,
              atorId: pedido.ator.id,
              recurso: pedido.recurso as "notaPrivada" | "registroPsicologico" | "fisioterapia",
              acaoTentada: "ler",
              registroId: pedido.registroId,
              anexoId: id,
            });
          throw new AcessoNegado();
        }
        await registrarEvento(tx, escopo, pedido.registroId, pedido.correlacaoId, id);
      });
      return {
        bytes,
        mime: anexo.mime as MimeAnexo,
        nome: `anexo-${id}.${anexo.mime === "application/pdf" ? "pdf" : anexo.mime === "image/png" ? "png" : "jpg"}`,
      };
    },
  };
}

/** Proxy sem URL S3, cache compartilhado ou renderização inline. */
export function respostaDownload(
  anexo: Awaited<ReturnType<ReturnType<typeof criarServicoAnexos>["baixar"]>>,
) {
  return new Response(new Uint8Array(anexo.bytes), {
    headers: {
      "Content-Type": anexo.mime,
      "Content-Length": String(anexo.bytes.length),
      "Content-Disposition": `attachment; filename="${anexo.nome}"`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "sandbox; default-src 'none'",
    },
  });
}
