import "server-only";
import { randomBytes } from "node:crypto";
import { z } from "zod";
import type { PrismaClient } from "../../../../shared/database/generated/prisma/client";
import { conferirSenha } from "../../../../shared/auth/senhas";
import { consumirLimites } from "../../../../shared/auth/limites";
import { INATIVIDADE_MS } from "../../../../shared/auth/servico";
import type { BancoSqlMfa } from "./repositorio-sql";
import { hashProvaMfa } from "./provas-sql";

const credenciais = z.object({
  email: z.string().trim().toLowerCase().pipe(z.email().max(254)),
  senha: z.string().min(1).max(128),
});
type UsuarioSenha = {
  id: string;
  clinicaId: string;
  senhaHash: string | null;
  versaoCredenciais: number;
};
export type DestinoProvaMfa = { finalidade: "senha" } | { finalidade: "reauth"; sessaoId: string };

/** Função interna do servidor: verifica senha de verdade, com os mesmos limites do login.
 * Não aceitar finalidade/origem de headers arbitrários nem expor como Server Action genérica. */
export function criarRegistroSenhaMfa(
  prisma: PrismaClient,
  banco: BancoSqlMfa,
  secret: string,
  agora = () => new Date(),
) {
  if (Buffer.byteLength(secret) < 32) throw new Error("Segredo de limites MFA inválido");
  return async (entrada: unknown, origem: string, destino: DestinoProvaMfa) => {
    const dados = credenciais.safeParse(entrada);
    const email = dados.success ? dados.data.email : "entrada-invalida";
    if (
      !(await consumirLimites(
        prisma,
        secret,
        [
          { chave: `conta:${email}`, maximo: 5 },
          { chave: `origem:${origem}`, maximo: 100 },
        ],
        agora(),
      ))
    )
      return null;
    if (!dados.success) {
      await conferirSenha("entrada-invalida", null);
      return null;
    }
    const usuario = await prisma.usuario.findUnique({
      where: { email },
      include: { clinica: true },
    });
    const correta = await conferirSenha(dados.data.senha, usuario?.senhaHash ?? null);
    if (!correta || !usuario?.ativo || !usuario.clinica.ativa) return null;
    if (destino.finalidade !== "senha" && destino.finalidade !== "reauth") return null;
    if (destino.finalidade === "reauth" && !z.uuid().safeParse(destino.sessaoId).success)
      return null;
    return banco.transacao(async (sql) => {
      const { rows } = await sql.query<UsuarioSenha>(
        `
        SELECT u.id, u."clinicaId", u."senhaHash", u."versaoCredenciais"
        FROM "Usuario" u JOIN "Clinica" c ON c.id = u."clinicaId"
        WHERE u.id = $1::uuid AND u."clinicaId" = $2::uuid AND u.ativo AND c.ativa
        FOR UPDATE OF u, c`,
        [usuario.id, usuario.clinicaId],
      );
      const atual = rows[0];
      if (
        rows.length !== 1 ||
        atual.senhaHash !== usuario.senhaHash ||
        atual.versaoCredenciais !== usuario.versaoCredenciais
      )
        return null;
      const instante = agora();
      if (destino.finalidade === "reauth") {
        const sessao = await sql.query<{ id: string }>(
          `
          SELECT id FROM "SessaoAutenticacao"
          WHERE id = $1::uuid AND "usuarioId" = $2::uuid AND "versaoCredenciais" = $3
            AND "revogadaEm" IS NULL AND "emitidaEm" <= $4 AND "expiraEm" > $4
            AND "ultimaAtividadeEm" > $5 FOR UPDATE`,
          [
            destino.sessaoId,
            atual.id,
            atual.versaoCredenciais,
            instante,
            new Date(instante.getTime() - INATIVIDADE_MS),
          ],
        );
        if (sessao.rows.length !== 1) return null;
      }
      const comprovante = randomBytes(32).toString("hex");
      const expiraEm = new Date(instante.getTime() + 5 * 60_000);
      const inserida = await sql.query<{ hash: string }>(
        `
        INSERT INTO "MfaProva" (hash, "clinicaId", "usuarioId", finalidade, "versaoCredenciais", "emitidaEm", "expiraEm", "sessaoReauthId")
        VALUES ($1, $2::uuid, $3::uuid, $4, $5, $6, $7, $8::uuid) RETURNING hash`,
        [
          hashProvaMfa(comprovante),
          atual.clinicaId,
          atual.id,
          destino.finalidade,
          atual.versaoCredenciais,
          instante,
          expiraEm,
          destino.finalidade === "reauth" ? destino.sessaoId : null,
        ],
      );
      if (inserida.rows.length !== 1) throw new Error("Registro da prova MFA indisponível");
      return { usuarioId: atual.id, clinicaId: atual.clinicaId, comprovante, expiraEm };
    });
  };
}
