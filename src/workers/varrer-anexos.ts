import { randomUUID } from "node:crypto";
import { z } from "zod";
import { carregarSujeito, type Solicitante } from "../shared/auth/policies/servidor";
import { AcessoNegado } from "../shared/auth/policies/erros";
import type { Prisma } from "../shared/database/generated/prisma/client";
import type { PrismaClient } from "../shared/database/generated/prisma/client";
import type { ChaveiroClinico, ContextoClinico } from "../shared/crypto/campos";
import type { Antivirus } from "../shared/storage/antivirus";
import { contextoAnexo, chaveObjeto, hashObjeto } from "../shared/storage/anexos";
import type { StoragePrivado } from "../shared/storage/s3";
import type { ResultadoVarredura } from "./anexos";
import { validarArquivo } from "../shared/storage/validacao";

/** Manutenção técnica da fila; não emite escopo de leitura clínica. */
async function permitir(tx: Prisma.TransactionClient, ator: Solicitante) {
  const sujeito = await carregarSujeito(tx, ator);
  if (!sujeito.perfis.includes("admin")) throw new AcessoNegado();
}

/** Uma iteração. O processo operacional agenda chamadas; nunca roda por request. */
export async function varrerProximoAnexo(
  banco: PrismaClient,
  storage: StoragePrivado,
  chaves: ChaveiroClinico,
  antivirus: Antivirus,
  solicitante: Solicitante,
): Promise<ResultadoVarredura> {
  // Snapshot impede troca de escopo pelo chamador durante awaits. Sem fallback global.
  const ator = z.strictObject({ id: z.uuid(), clinicaId: z.uuid() }).parse(solicitante);
  const leaseId = randomUUID();
  const anexo = await banco.$transaction(async (tx) => {
    await permitir(tx, ator);
    // Leases esgotadas são encerradas sem disponibilizar o objeto.
    await tx.$executeRaw`UPDATE "AnexoPrivado" SET estado = 'erro', "leaseId" = NULL, "leaseAte" = NULL, "atualizadoEm" = clock_timestamp() WHERE "clinicaId" = ${ator.clinicaId}::uuid AND estado = 'varrendo' AND "leaseAte" < clock_timestamp() AND tentativas >= 5`;
    const ids = await tx.$queryRaw<
      { id: string }[]
    >`SELECT id FROM "AnexoPrivado" WHERE "clinicaId" = ${ator.clinicaId}::uuid AND tentativas < 5 AND ((estado = 'quarentena' AND "proximaTentativa" <= clock_timestamp()) OR (estado = 'varrendo' AND "leaseAte" < clock_timestamp())) ORDER BY "criadoEm", id FOR UPDATE SKIP LOCKED LIMIT 1`;
    if (!ids[0]) return null;
    await tx.$executeRaw`UPDATE "AnexoPrivado" SET estado = 'varrendo', "leaseId" = ${leaseId}::uuid, "leaseAte" = clock_timestamp() + interval '2 minutes', tentativas = tentativas + 1, "atualizadoEm" = clock_timestamp() WHERE id = ${ids[0].id}::uuid AND "clinicaId" = ${ator.clinicaId}::uuid`;
    return tx.anexoPrivado.findUniqueOrThrow({
      where: { id: ids[0].id, clinicaId: ator.clinicaId },
    });
  });
  if (!anexo) return null;
  let estado: "disponivel" | "rejeitado" | "quarentena" | "erro";
  try {
    const objeto = await storage.ler(chaveObjeto(anexo.clinicaId, anexo.id));
    if (hashObjeto(objeto) !== anexo.hashObjeto) throw new Error();
    const bytes = chaves.abrirArquivo(
      JSON.parse(objeto.toString("utf8")),
      contextoAnexo(
        anexo.clinicaId,
        anexo.recurso as ContextoClinico["recurso"],
        anexo.registroId,
        anexo.id,
      ),
    );
    if (bytes.length !== anexo.tamanho) throw new Error();
    const resultado = await antivirus.verificar(bytes);
    if (resultado !== "limpo" && resultado !== "infectado") throw new Error();
    if (resultado === "infectado") estado = "rejeitado";
    else {
      await validarArquivo(bytes, anexo.mime);
      estado = "disponivel";
    }
  } catch {
    estado = anexo.tentativas >= 5 ? "erro" : "quarentena";
  }
  const esperaMs = 2 ** anexo.tentativas * 1000 + Math.floor(Math.random() * 1000);
  const confirmados = await banco.$transaction(async (tx) => {
    await permitir(tx, ator);
    return tx.$executeRaw`UPDATE "AnexoPrivado" SET estado = ${estado}, "leaseId" = NULL, "leaseAte" = NULL, "atualizadoEm" = clock_timestamp(), "proximaTentativa" = clock_timestamp() + ${esperaMs} * interval '1 millisecond' WHERE id = ${anexo.id}::uuid AND "clinicaId" = ${ator.clinicaId}::uuid AND estado = 'varrendo' AND "leaseId" = ${leaseId}::uuid`;
  });
  // Resultado superado não é um ciclo ocioso/saudável.
  if (confirmados !== 1) throw new Error("Confirmação de varredura indisponível.");
  return { id: anexo.id, estado };
}
