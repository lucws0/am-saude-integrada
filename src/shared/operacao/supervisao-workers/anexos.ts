import { z } from "zod";
import { lstat, open, realpath, rename, unlink } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import path from "node:path";
import type { PrismaClient } from "../../database/generated/prisma/client";
import { carregarSujeito } from "../../auth/policies/servidor";
import { AcessoNegado } from "../../auth/policies/erros";
import { configuracaoWorkerAnexos, type ResumoCicloAnexos } from "../../../workers/anexos";
import { evidenciaSchema, type Evidencia } from "./index";

const contador = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
const resumoSchema = z.strictObject({
  evento: z.literal("worker_anexos"),
  instante: z.iso.datetime(),
  processados: contador,
  liberados: contador,
  rejeitados: contador,
  falhas: contador,
  retries: contador,
  pendentes: contador,
});
const filaSchema = z.strictObject({
  falhas: contador,
  retries: contador,
  pendentes: contador,
  leasesExpirados: contador,
});
export type FilaAnexos = z.infer<typeof filaSchema>;
export type EntradaEvidenciaAnexos = { worker: "anexos"; evidencia: Evidencia };
export class EvidenciaAnexosIndisponivel extends Error {
  constructor() {
    super("Evidência de anexos indisponível.");
  }
}

/** Coleta somente agregados da clínica, após revalidar a identidade operacional. */
export async function coletarFilaAnexos(
  banco: PrismaClient,
  solicitante: { id: string; clinicaId: string },
): Promise<FilaAnexos> {
  const ator = z.strictObject({ id: z.uuid(), clinicaId: z.uuid() }).parse(solicitante);
  return banco.$transaction(async (tx) => {
    const sujeito = await carregarSujeito(tx, ator);
    if (!sujeito.perfis.includes("admin")) throw new AcessoNegado();
    const [fila] = await tx.$queryRaw<FilaAnexos[]>`
      SELECT
        count(*) FILTER (WHERE estado IN ('erro', 'rejeitado'))::integer AS falhas,
        count(*) FILTER (WHERE estado IN ('quarentena', 'varrendo') AND tentativas > 0)::integer AS retries,
        count(*) FILTER (WHERE estado IN ('recebendo', 'quarentena', 'varrendo'))::integer AS pendentes,
        count(*) FILTER (WHERE estado = 'varrendo' AND ("leaseAte" IS NULL OR "leaseAte" < CURRENT_TIMESTAMP))::integer AS "leasesExpirados"
      FROM "AnexoPrivado" WHERE "clinicaId" = ${ator.clinicaId}::uuid`;
    return filaSchema.parse(fila);
  });
}

/** Não renova o relógio: vincula agregados ao heartbeat do ciclo realmente concluído. */
export function criarAdapterEvidenciaAnexos(
  env: Record<string, string | undefined>,
  adapters: {
    coletar: (ator: { id: string; clinicaId: string }) => Promise<FilaAnexos>;
    gravar: (entrada: EntradaEvidenciaAnexos) => Promise<void>;
  },
) {
  if (env.SUPERVISAO_WORKERS_HABILITADA !== "true") throw new EvidenciaAnexosIndisponivel();
  z.coerce.number().int().min(1).max(3600).parse(env.SUPERVISAO_PROCESSAMENTO_SEGUNDOS);
  const config = configuracaoWorkerAnexos(env);
  const ator = Object.freeze({ ...config.ator });
  return async (resumo: ResumoCicloAnexos): Promise<EntradaEvidenciaAnexos> => {
    try {
      const r = resumoSchema.parse(resumo);
      if (
        r.processados !== r.liberados + r.rejeitados + r.falhas ||
        r.retries > r.falhas ||
        r.pendentes !== r.retries ||
        Date.parse(r.instante) > Date.now()
      )
        throw new Error();
      const fila = filaSchema.parse(await adapters.coletar(ator));
      const evidencia: Evidencia = {
        worker: "anexos",
        clinicaId: ator.clinicaId,
        atorId: ator.id,
        heartbeat: r.instante,
        falhas: Math.max(fila.falhas, r.falhas + r.rejeitados),
        retries: Math.max(fila.retries, r.retries),
        pendentes: Math.max(fila.pendentes, r.pendentes),
        leasesExpirados: fila.leasesExpirados,
        ultimaSaida: r.falhas || r.rejeitados || r.pendentes ? 2 : 0,
      };
      const entrada: EntradaEvidenciaAnexos = { worker: "anexos", evidencia };
      // O writer recebe cópia: mutação pelo adapter não altera o retorno.
      await adapters.gravar(structuredClone(entrada));
      return entrada;
    } catch {
      throw new EvidenciaAnexosIndisponivel();
    }
  };
}

/** Escrita atômica opt-in em diretório privado existente; não cria diretórios/serviços. */
export function criarGravadorEvidenciaAnexos(destino: string) {
  if (!path.isAbsolute(destino) || path.normalize(destino) !== destino)
    throw new EvidenciaAnexosIndisponivel();
  return async (entrada: EntradaEvidenciaAnexos) => {
    let temporario: string | undefined;
    try {
      const validada = z
        .strictObject({ worker: z.literal("anexos"), evidencia: evidenciaSchema })
        .parse(entrada);
      if (validada.evidencia.worker !== "anexos") throw new Error();
      const diretorio = path.dirname(destino);
      const stat = await lstat(diretorio);
      const uid = process.getuid?.();
      if (
        uid === undefined ||
        !stat.isDirectory() ||
        stat.isSymbolicLink() ||
        stat.uid !== uid ||
        (stat.mode & 0o077) !== 0 ||
        (await realpath(diretorio)) !== diretorio
      )
        throw new Error();
      try {
        const atual = await lstat(destino);
        if (
          !atual.isFile() ||
          atual.isSymbolicLink() ||
          atual.uid !== uid ||
          (atual.mode & 0o077) !== 0
        )
          throw new Error();
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
      }
      temporario = path.join(diretorio, `.evidencia-${randomUUID()}.tmp`);
      const arquivo = await open(temporario, "wx", 0o600);
      try {
        await arquivo.writeFile(JSON.stringify(validada) + "\n");
        await arquivo.sync();
      } finally {
        await arquivo.close();
      }
      await rename(temporario, destino);
      temporario = undefined;
      const pasta = await open(diretorio, "r");
      try {
        await pasta.sync();
      } finally {
        await pasta.close();
      }
    } catch {
      throw new EvidenciaAnexosIndisponivel();
    } finally {
      if (temporario) await unlink(temporario).catch(() => {});
    }
  };
}
