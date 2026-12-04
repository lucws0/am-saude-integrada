import type { Prisma } from "../../database/generated/prisma/client";
import { z } from "zod";
import type { CodigoPerfil } from "../../../modules/identidade/domain/perfis";
import { registrarNegativaClinica } from "../../audit/eventos";
import { AcessoNegado } from "./erros";
import {
  definirEscopo,
  type Acao,
  type Especialidade,
  type Recurso,
  type SujeitoAcesso,
} from "./matriz";
export type Solicitante = Readonly<{ id: string; clinicaId: string }>;

const recursosClinicos = new Set<Recurso>(["notaPrivada", "registroPsicologico", "fisioterapia"]);
type LinhaSujeito = {
  id: string;
  clinicaId: string;
  versaoCredenciais: number;
  perfis: CodigoPerfil[];
  profissionalId: string | null;
  profissionalClinicaId: string | null;
  profissionalAtivo: boolean | null;
  especialidades: Especialidade[];
};

/** Infraestrutura interna. Uma leitura ao banco por decisão, sem cache de perfis. */
export async function carregarSujeito(
  tx: Prisma.TransactionClient,
  ator: Solicitante,
): Promise<SujeitoAcesso> {
  if (!z.uuid().safeParse(ator.id).success || !z.uuid().safeParse(ator.clinicaId).success)
    throw new AcessoNegado();
  const linhas = await tx.$queryRaw<LinhaSujeito[]>`
    SELECT u.id, u."clinicaId", u."versaoCredenciais",
      p.id AS "profissionalId", p."clinicaId" AS "profissionalClinicaId", p.ativo AS "profissionalAtivo",
      COALESCE((SELECT array_agg(perfil.codigo::text) FROM "UsuarioPerfil" up JOIN "Perfil" perfil ON perfil.id = up."perfilId" WHERE up."usuarioId" = u.id), ARRAY[]::text[]) AS perfis,
      COALESCE((SELECT array_agg(CASE perfil.codigo WHEN 'psicologo' THEN 'psicologia' WHEN 'fisioterapeuta' THEN 'fisioterapia' END) FROM "UsuarioPerfil" up JOIN "Perfil" perfil ON perfil.id = up."perfilId" WHERE up."usuarioId" = u.id AND perfil.codigo IN ('psicologo', 'fisioterapeuta')), ARRAY[]::text[]) AS especialidades
    FROM "Usuario" u JOIN "Clinica" c ON c.id = u."clinicaId"
    LEFT JOIN "Profissional" p ON p."usuarioId" = u.id
    WHERE u.id = ${ator.id}::uuid AND u."clinicaId" = ${ator.clinicaId}::uuid AND u.ativo AND u."desativadoEm" IS NULL AND c.ativa`;
  const u = linhas[0];
  if (!u) throw new AcessoNegado();
  return Object.freeze({
    usuarioId: u.id,
    clinicaId: u.clinicaId,
    ativo: true,
    clinicaAtiva: true,
    versaoCredenciais: u.versaoCredenciais,
    perfis: Object.freeze(u.perfis),
    profissional:
      u.profissionalId && u.profissionalClinicaId
        ? Object.freeze({
            id: u.profissionalId,
            clinicaId: u.profissionalClinicaId,
            ativo: u.profissionalAtivo === true,
            especialidades: Object.freeze(u.especialidades),
          })
        : null,
  });
}
export async function autorizar(
  tx: Prisma.TransactionClient,
  ator: Solicitante,
  recurso: Recurso,
  acao: Acao,
  contexto?: { registroId?: string | null; correlacaoId?: string | null; anexoId?: string | null },
) {
  const sujeito = await carregarSujeito(tx, ator).catch(async (erro) => {
    if (erro instanceof AcessoNegado && recursosClinicos.has(recurso)) {
      const atorId = z.uuid().safeParse(ator.id).success ? ator.id : null;
      const clinicaId = z.uuid().safeParse(ator.clinicaId).success ? ator.clinicaId : null;
      if (atorId && clinicaId) {
        await registrarNegativaClinica({
          clinicaId,
          atorId,
          recurso: recurso as "notaPrivada" | "registroPsicologico" | "fisioterapia",
          acaoTentada: acao,
          registroId: contexto?.registroId ?? null,
          correlacaoId: contexto?.correlacaoId ?? null,
          anexoId: contexto?.anexoId ?? null,
        });
      }
    }
    throw erro;
  });
  const escopo = definirEscopo(sujeito, recurso, acao);
  if (!escopo) {
    if (recursosClinicos.has(recurso)) {
      await registrarNegativaClinica({
        clinicaId: ator.clinicaId,
        atorId: ator.id,
        recurso: recurso as "notaPrivada" | "registroPsicologico" | "fisioterapia",
        acaoTentada: acao,
        registroId: contexto?.registroId ?? null,
        correlacaoId: contexto?.correlacaoId ?? null,
        anexoId: contexto?.anexoId ?? null,
      });
    }
    throw new AcessoNegado();
  }
  return escopo;
}
