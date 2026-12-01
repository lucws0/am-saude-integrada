import "server-only";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { Prisma } from "../database/generated/prisma/client";
import { obterBanco } from "../database/client";
import { validarEscopo, type Escopo } from "../auth/policies/matriz";
import { contextoSchema } from "../crypto/campos";
import { AcessoNegado } from "../auth/policies/erros";

export class AuditoriaIndisponivel extends Error {
  constructor() {
    super("Não foi possível registrar a operação clínica.");
    this.name = "AuditoriaIndisponivel";
  }
}

const recursosClinicos = ["notaPrivada", "registroPsicologico", "fisioterapia"] as const;
const acoesTentadas = ["ler", "listar", "criar", "alterar", "exportar"] as const;
type RecursoClinico = (typeof recursosClinicos)[number];
type AcaoTentada = (typeof acoesTentadas)[number];

const negativaSchema = z.object({
  clinicaId: z.uuid(),
  atorId: z.uuid(),
  recurso: z.enum(recursosClinicos),
  acaoTentada: z.enum(acoesTentadas),
  registroId: z.uuid().nullable().optional(),
  correlacaoId: z.uuid().nullable().optional(),
  anexoId: z.uuid().nullable().optional(),
});

/** Lista fechada: sem texto livre, payload, nomes, diagnósticos, URLs ou chaves. */
export async function registrarEvento(
  tx: Prisma.TransactionClient,
  escopo: Escopo,
  registroId: string,
  correlacaoId: string,
  anexoId: string | null = null,
) {
  try {
    validarEscopo(escopo);
    const c = contextoSchema.parse({
      clinicaId: escopo.clinicaId,
      recurso: escopo.recurso,
      registroId,
      campo: "conteudoCifrado",
    });
    z.uuid().parse(correlacaoId);
    if (anexoId !== null) z.uuid().parse(anexoId);
    await tx.$executeRaw`INSERT INTO "EventoAuditoria" ("clinicaId", "atorId", recurso, "registroId", acao, "acaoTentada", "correlacaoId", "anexoId") VALUES (${c.clinicaId}::uuid, ${escopo.usuarioId}::uuid, ${c.recurso}, ${c.registroId}::uuid, ${escopo.acao}, NULL, ${correlacaoId}::uuid, ${anexoId}::uuid)`;
  } catch (erro) {
    if (erro instanceof AuditoriaIndisponivel) throw erro;
    throw new AuditoriaIndisponivel();
  }
}

/**
 * T-4.6: registra tentativa clínica negada fora da transação abortada.
 * Não registra falso sucesso, texto livre, payload ou indicação de existência de NotaPrivada.
 */
export async function registrarNegativaClinica(input: {
  clinicaId: string;
  atorId: string;
  recurso: RecursoClinico;
  acaoTentada: AcaoTentada;
  registroId?: string | null;
  correlacaoId?: string | null;
  anexoId?: string | null;
}) {
  const dados = negativaSchema.parse(input);
  const correlacaoId = dados.correlacaoId ?? randomUUID();
  const registroId = dados.registroId ?? null;
  const anexoId = dados.anexoId ?? null;
  try {
    await obterBanco().$executeRaw`
      INSERT INTO "EventoAuditoria"
        ("clinicaId", "atorId", recurso, "registroId", acao, "acaoTentada", "correlacaoId", "anexoId")
      VALUES (
        ${dados.clinicaId}::uuid,
        ${dados.atorId}::uuid,
        ${dados.recurso},
        ${registroId}::uuid,
        'negar',
        ${dados.acaoTentada},
        ${correlacaoId}::uuid,
        ${anexoId}::uuid
      )`;
  } catch (erro) {
    console.error("[auditoria] falha ao registrar negativa clínica", {
      recurso: dados.recurso,
      acaoTentada: dados.acaoTentada,
    });
    if (erro instanceof Error) console.error(erro.message);
  }
}

export async function negarAcessoClinico(input: {
  clinicaId: string;
  atorId: string;
  recurso: RecursoClinico;
  acaoTentada: AcaoTentada;
  registroId?: string | null;
  correlacaoId?: string | null;
  anexoId?: string | null;
}): Promise<never> {
  await registrarNegativaClinica(input).catch(() => undefined);
  throw new AcessoNegado();
}
