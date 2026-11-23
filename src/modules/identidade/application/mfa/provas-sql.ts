import "server-only";
import { createHash } from "node:crypto";
import { z } from "zod";
import type { AtorMfa } from "./servico";
import type { ConexaoSqlMfa, ProvasMfa } from "./repositorio-sql";

export type IdentidadeProvaMfa = {
  id: string;
  clinicaId: string;
  versaoCredenciais: number;
  finalidade: "senha" | "reauth";
};
export function hashProvaMfa(comprovante: string) {
  return createHash("sha256").update(`am-mfa-prova:v1:${comprovante}`).digest("hex");
}
const atorValido = (a: AtorMfa) =>
  z.uuid().safeParse(a.usuarioId).success &&
  z.uuid().safeParse(a.clinicaId).success &&
  /^[a-f0-9]{64}$/.test(a.comprovante);
const condicoes = `
  p."hash" = $1 AND p."usuarioId" = $2::uuid AND p."clinicaId" = $3::uuid
  AND u.id = p."usuarioId" AND u."clinicaId" = p."clinicaId"
  AND c.id = u."clinicaId" AND u.ativo AND c.ativa
  AND p."versaoCredenciais" = u."versaoCredenciais"
  AND p."emitidaEm" <= $4 AND p."expiraEm" > $4
  AND p."consumidaEm" IS NULL AND p."revogadaEm" IS NULL
  AND (p.finalidade = 'senha' OR EXISTS (
    SELECT 1 FROM "SessaoAutenticacao" s
    WHERE s.id = p."sessaoReauthId" AND s."usuarioId" = u.id
      AND s."versaoCredenciais" = u."versaoCredenciais" AND s."revogadaEm" IS NULL
      AND s."emitidaEm" <= $4 AND s."expiraEm" > $4
      AND s."ultimaAtividadeEm" > $4::timestamptz - interval '30 minutes'
  ))`;

/** Sem função de registro baseada em boolean/snapshot recebido de fora do servidor. */
export function criarProvasSqlMfa(
  aoConsumirSenha: (
    sql: ConexaoSqlMfa,
    identidade: IdentidadeProvaMfa,
    instante: Date,
  ) => Promise<void>,
  agora: () => Date = () => new Date(),
): ProvasMfa {
  // Autorizações só valem na mesma conexão e para a mesma finalidade/prova.
  const autorizadas = new WeakMap<
    ConexaoSqlMfa,
    { ator: AtorMfa; finalidade: "senha" | "reauth" }
  >();
  return {
    async autorizar(sql, ator, finalidade) {
      autorizadas.delete(sql);
      if (!atorValido(ator)) return false;
      const esperada = finalidade === "cadastro" ? "reauth" : "senha";
      const { rows } = await sql.query<IdentidadeProvaMfa>(
        `
        SELECT u.id, u."clinicaId", u."versaoCredenciais", p.finalidade
        FROM "MfaProva" p JOIN "Usuario" u ON u.id = p."usuarioId"
        JOIN "Clinica" c ON c.id = u."clinicaId"
        WHERE ${condicoes} AND p.finalidade = $5
        FOR UPDATE OF u, c, p`,
        [hashProvaMfa(ator.comprovante), ator.usuarioId, ator.clinicaId, agora(), esperada],
      );
      if (rows.length !== 1 || rows[0].finalidade !== esperada) return false;
      if (esperada === "reauth") {
        const sessao = await sql.query<{ id: string }>(
          `SELECT s.id FROM "SessaoAutenticacao" s
          JOIN "MfaProva" p ON p."sessaoReauthId" = s.id
          WHERE p.hash = $1 AND p."usuarioId" = $2::uuid AND p."clinicaId" = $3::uuid
            AND s."usuarioId" = p."usuarioId" AND s."versaoCredenciais" = p."versaoCredenciais"
            AND s."revogadaEm" IS NULL AND s."emitidaEm" <= $4 AND s."expiraEm" > $4
            AND s."ultimaAtividadeEm" > $4::timestamptz - interval '30 minutes'
          FOR UPDATE OF s`,
          [hashProvaMfa(ator.comprovante), ator.usuarioId, ator.clinicaId, agora()],
        );
        if (sessao.rows.length !== 1) return false;
      }
      autorizadas.set(sql, { ator: { ...ator }, finalidade: esperada });
      return true;
    },
    async consumir(sql, ator) {
      const autorizada = autorizadas.get(sql);
      autorizadas.delete(sql);
      if (
        !atorValido(ator) ||
        !autorizada ||
        autorizada.ator.usuarioId !== ator.usuarioId ||
        autorizada.ator.clinicaId !== ator.clinicaId ||
        autorizada.ator.comprovante !== ator.comprovante
      )
        throw new Error("Prova MFA inválida");
      const instante = agora();
      const { rows } = await sql.query<IdentidadeProvaMfa>(
        `
        UPDATE "MfaProva" p SET "consumidaEm" = $4
        FROM "Usuario" u, "Clinica" c
        WHERE ${condicoes} AND p.finalidade = $5
        RETURNING u.id, u."clinicaId", u."versaoCredenciais", p.finalidade`,
        [
          hashProvaMfa(ator.comprovante),
          ator.usuarioId,
          ator.clinicaId,
          instante,
          autorizada.finalidade,
        ],
      );
      if (rows.length !== 1) throw new Error("Prova MFA expirada, revogada ou consumida");
      if (rows[0].finalidade === "reauth") {
        // Ao ativar o fator, sessões antigas que só provaram senha perdem acesso.
        // Preserva apenas a sessão que acabou de provar senha e TOTP, para que
        // o usuário consiga guardar seus códigos de recuperação.
        await sql.query(
          `UPDATE "SessaoAutenticacao" SET "revogadaEm" = $4
           WHERE "usuarioId" = $2::uuid AND "revogadaEm" IS NULL
             AND id <> (SELECT "sessaoReauthId" FROM "MfaProva"
               WHERE hash=$1 AND "usuarioId"=$2::uuid AND "clinicaId"=$3::uuid)
           RETURNING id`,
          [hashProvaMfa(ator.comprovante), ator.usuarioId, ator.clinicaId, instante],
        );
      }
      if (rows[0].finalidade === "senha") await aoConsumirSenha(sql, rows[0], instante);
    },
  };
}
