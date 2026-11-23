import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { PrismaClient } from "../../../../shared/database/generated/prisma/client";
import { autorizar, type Solicitante } from "../../../../shared/auth/policies/servidor";
import { registrarEvento } from "../../../../shared/audit/eventos";
import { AcessoNegado } from "../../../../shared/auth/policies/erros";
import type { ChaveiroClinico } from "../../../../shared/crypto/campos";
import { criarAdaptersPrismaExportacaoClinica } from "../../../pacientes/application/privacidade/exportacao-clinica/prisma";
import { hashClinico, lerPedido, ultimoEvento } from "./prisma";

const comum = {
  solicitacaoId: z.uuid(),
  versao: z.number().int().positive(),
  chave: z.uuid(),
  recurso: z.enum(["registroPsicologico", "fisioterapia"]),
  confirmarParcelaPropria: z.literal(true),
};
export const comandoAprovacaoClinica = z.discriminatedUnion("acao", [
  z.strictObject({
    ...comum,
    acao: z.literal("aprovar"),
    fontesHash: z.string().regex(/^[a-f0-9]{64}$/),
    politicaReferencia: z.string().trim().min(1).max(160),
  }),
  z.strictObject({ ...comum, acao: z.literal("revogar"), aprovacaoId: z.uuid() }),
]);

/** Composição interna: ator exclusivamente da sessão; não habilita entrega ou download. */
export function criarAprovacaoClinicaPrisma(
  banco: Pick<PrismaClient, "$transaction">,
  chaves: () => ChaveiroClinico,
) {
  const fontes = criarAdaptersPrismaExportacaoClinica(chaves);
  return {
    async executar(ator: Solicitante, entrada: unknown) {
      const c = comandoAprovacaoClinica.parse(entrada);
      return banco.$transaction(
        async (tx) => {
          let escopo = await autorizar(tx, ator, c.recurso, "exportar");
          if (!escopo.profissionalId) throw new AcessoNegado();
          const p = await lerPedido(tx, ator, c.solicitacaoId);
          if (p.versao !== c.versao) throw new AcessoNegado();
          const hash = hashClinico(c);
          const [replay] = await tx.$queryRaw<{ id: string; hash: string; auditada: boolean }[]>`
          SELECT a.id,a.hash,EXISTS(SELECT 1 FROM "AuditoriaAprovacaoClinica" t
            WHERE t."eventoId"=a.id AND t.hash=a.hash AND t."clinicaId"=a."clinicaId"
              AND t."autorUsuarioId"=a."autorUsuarioId") AS auditada
          FROM "AprovacaoClinicaAutor" a WHERE a."clinicaId"=${ator.clinicaId}::uuid
            AND a."autorUsuarioId"=${ator.id}::uuid AND a.chave=${c.chave}::uuid FOR SHARE OF a`;
          const ultimo = await ultimoEvento(tx, p, escopo);
          if (
            replay &&
            (replay.hash !== hash ||
              !replay.auditada ||
              ultimo?.id !== replay.id ||
              ultimo.solicitacaoVersao !== p.versao ||
              ultimo.pacienteId !== p.pacienteId ||
              ultimo.identidadeHash !== hashClinico(p.identidadeReferencia))
          )
            throw new AcessoNegado();
          const id = randomUUID();
          const profissionalId = escopo.profissionalId;
          let fontesHash: string;
          let politica: string | null = null;
          let alvo: string | null = null;
          if (c.acao === "aprovar") {
            const rows = await fontes.fonte(tx, { escopo, pacienteId: p.pacienteId });
            fontesHash = hashClinico(rows.sort((a, b) => a.id.localeCompare(b.id)));
            if (fontesHash !== c.fontesHash) throw new AcessoNegado();
            for (const r of rows) await registrarEvento(tx, escopo, r.id, id);
            politica = c.politicaReferencia;
          } else {
            if (
              !ultimo ||
              (replay
                ? ultimo.acao !== "revogar"
                : ultimo.id !== c.aprovacaoId || ultimo.acao !== "aprovar")
            )
              throw new AcessoNegado();
            fontesHash = ultimo.fontesHash;
            alvo = c.aprovacaoId;
          }
          if (replay) return { id: replay.id, acao: c.acao };
          escopo = await autorizar(tx, ator, c.recurso, "exportar");
          if (escopo.profissionalId !== profissionalId) throw new AcessoNegado();
          const n = await tx.$executeRaw`
          INSERT INTO "AprovacaoClinicaAutor" (id,"clinicaId","solicitacaoId","solicitacaoVersao","pacienteId",
            "autorUsuarioId","autorProfissionalId",recurso,acao,chave,hash,"identidadeHash","fontesHash","politicaReferencia","revogaId")
          VALUES (${id}::uuid,${p.clinicaId}::uuid,${p.id}::uuid,${p.versao},${p.pacienteId}::uuid,
            ${ator.id}::uuid,${escopo.profissionalId}::uuid,${c.recurso},${c.acao},${c.chave}::uuid,${hash},
            ${hashClinico(p.identidadeReferencia)},${fontesHash},${politica},${alvo}::uuid)`;
          if (n !== 1) throw new AcessoNegado();
          const auditados = await tx.$executeRaw`
          INSERT INTO "AuditoriaAprovacaoClinica" ("eventoId","clinicaId","autorUsuarioId",hash)
          VALUES (${id}::uuid,${p.clinicaId}::uuid,${ator.id}::uuid,${hash})`;
          if (auditados !== 1) throw new AcessoNegado();
          return { id, acao: c.acao };
        },
        { isolationLevel: "Serializable" },
      );
    },
  };
}
