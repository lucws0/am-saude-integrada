import { createHash } from "node:crypto";
import { z } from "zod";
import type { Prisma } from "../../../../shared/database/generated/prisma/client";
import type { Escopo } from "../../../../shared/auth/policies/matriz";
import type { Solicitante } from "../../../../shared/auth/policies/servidor";
import { AcessoNegado } from "../../../../shared/auth/policies/erros";

export const hashClinico = (v: unknown) =>
  createHash("sha256").update(JSON.stringify(v)).digest("hex");
export const pedidoClinicoSchema = z.object({
  id: z.uuid(),
  clinicaId: z.uuid(),
  pacienteId: z.uuid(),
  versao: z.number().int().positive(),
  tipo: z.enum(["acesso", "exportacao"]),
  estado: z.enum(["em_analise", "aguardando_parecer"]),
  identidadeReferencia: z.string().refine((v) => v.trim().length > 0),
});
export type Pedido = z.infer<typeof pedidoClinicoSchema>;
export async function lerPedido(tx: Prisma.TransactionClient, ator: Solicitante, id: string) {
  const [nivel] = await tx.$queryRaw<
    { nivel: string }[]
  >`SELECT current_setting('transaction_isolation') AS nivel`;
  if (nivel?.nivel !== "serializable") throw new AcessoNegado();
  const [ref] = await tx.$queryRaw<{ pacienteId: string }[]>`
    SELECT "pacienteId" FROM "SolicitacaoTitular" WHERE id=${id}::uuid AND "clinicaId"=${ator.clinicaId}::uuid`;
  if (!ref) throw new AcessoNegado();
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${ator.clinicaId + ":" + ref.pacienteId},120005))`;
  const [row] = await tx.$queryRaw<unknown[]>`
    SELECT s.id,s."clinicaId",s."pacienteId",s.versao,s.tipo,s.estado,s."identidadeReferencia"
    FROM "SolicitacaoTitular" s JOIN "Paciente" p ON p.id=s."pacienteId" AND p."clinicaId"=s."clinicaId"
    WHERE s.id=${id}::uuid AND s."clinicaId"=${ator.clinicaId}::uuid FOR UPDATE OF s,p`;
  const p = pedidoClinicoSchema.parse(row);
  if (p.id !== id || p.clinicaId !== ator.clinicaId || p.pacienteId !== ref.pacienteId)
    throw new AcessoNegado();
  return p;
}
export const eventoSchema = z.object({
  id: z.uuid(),
  acao: z.enum(["aprovar", "revogar"]),
  hash: z.string().regex(/^[a-f0-9]{64}$/),
  solicitacaoVersao: z.number().int().positive(),
  pacienteId: z.uuid(),
  identidadeHash: z.string(),
  fontesHash: z.string(),
  auditada: z.literal(true),
});
export async function ultimoEvento(tx: Prisma.TransactionClient, p: Pedido, e: Escopo) {
  if (
    !e.profissionalId ||
    e.clinicaId !== p.clinicaId ||
    !["registroPsicologico", "fisioterapia"].includes(e.recurso)
  )
    throw new AcessoNegado();
  const rows = await tx.$queryRaw<unknown[]>`
    SELECT a.id,a.acao,a.hash,a."solicitacaoVersao",a."pacienteId",a."identidadeHash",a."fontesHash",
      EXISTS(SELECT 1 FROM "AuditoriaAprovacaoClinica" t WHERE t."eventoId"=a.id
        AND t."clinicaId"=a."clinicaId" AND t."autorUsuarioId"=a."autorUsuarioId" AND t.hash=a.hash) AS auditada
    FROM "AprovacaoClinicaAutor" a WHERE a."clinicaId"=${p.clinicaId}::uuid AND a."solicitacaoId"=${p.id}::uuid
      AND a."autorUsuarioId"=${e.usuarioId}::uuid AND a."autorProfissionalId"=${e.profissionalId}::uuid
      AND a.recurso=${e.recurso} ORDER BY a.ordem DESC LIMIT 1 FOR SHARE OF a`;
  return rows.length ? eventoSchema.parse(rows[0]) : null;
}
export async function lerAprovacaoVigente(
  tx: Prisma.TransactionClient,
  p: Pedido,
  e: Escopo,
  fontesHash: string,
) {
  const a = await ultimoEvento(tx, p, e);
  if (
    !a ||
    a.acao !== "aprovar" ||
    a.solicitacaoVersao !== p.versao ||
    a.pacienteId !== p.pacienteId ||
    a.identidadeHash !== hashClinico(p.identidadeReferencia) ||
    a.fontesHash !== fontesHash
  )
    throw new AcessoNegado();
  return a;
}
